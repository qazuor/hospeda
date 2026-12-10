/**
 * @file user.ban.test.ts
 *
 * `UserService.banUser` / `unbanUser` (HOS-2766 §6.10): the ONLY write path of
 * `users.banned`.
 *
 * - Permission `USER_BLOCK`, checked before the input is validated, so the
 *   route order is 403 → 400 → 404 → 422.
 * - The ban and the revocation of every session of the user run in ONE
 *   transaction: a failed revocation fails the call, which rolls the ban back.
 * - Self-ban is a business rule: 422-mapped `VALIDATION_ERROR`, reason
 *   `CANNOT_BAN_SELF`.
 * - Unban clears the three columns and never touches sessions.
 */

import { UserModel } from '@repo/db';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

const { revokeUserSessionsMock, withServiceTransactionMock, FAKE_TX } = vi.hoisted(() => {
    const FAKE_TX = { __fakeTx: true };
    return {
        FAKE_TX,
        revokeUserSessionsMock: vi.fn(),
        withServiceTransactionMock: vi.fn(
            async (fn: (ctx: { tx: unknown; hookState: object }) => Promise<unknown>) =>
                fn({ tx: FAKE_TX, hookState: {} })
        )
    };
});

vi.mock('../../../src/services/user/user.session-revocation', () => ({
    revokeUserSessions: revokeUserSessionsMock
}));
vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: withServiceTransactionMock
}));

import { UserService } from '../../../src/services/user/user.service';
import { createActor } from '../../factories/actorFactory';
import { createUser } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectForbiddenError,
    expectInternalError,
    expectNotFoundError,
    expectSuccess,
    expectValidationError
} from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as Mock;

describe('UserService.banUser / unbanUser (HOS-2766)', () => {
    let service: UserService;
    let userModelMock: UserModel;
    const targetId = getMockId('user', 'target') as string;
    const blocker = createActor({
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.USER_BLOCK]
    });
    const clientManager = createActor({
        roles: [RoleEnum.CLIENT_MANAGER],
        permissions: [PermissionEnum.USER_READ_ALL, PermissionEnum.USER_UPDATE_ANY]
    });
    const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    beforeEach(() => {
        vi.clearAllMocks();
        revokeUserSessionsMock.mockResolvedValue({ revokedCount: 3 });
        userModelMock = createTypedModelMock(UserModel, ['findById', 'update']);
        asMock(userModelMock.findById).mockResolvedValue(
            createUser({ id: targetId, deletedAt: null })
        );
        asMock(userModelMock.update).mockImplementation(
            async (_where: unknown, data: Record<string, unknown>) =>
                createUser({ id: targetId, ...data })
        );
        service = createServiceTestInstance(UserService, userModelMock, createLoggerMock());
    });

    describe('banUser', () => {
        it('writes the ban and revokes every session in the same transaction', async () => {
            // Arrange
            const expiresAt = future();

            // Act
            const result = await service.banUser({
                actor: blocker,
                userId: targetId,
                reason: 'Spam',
                expiresAt
            });

            // Assert
            expectSuccess(result);
            expect(result.data).toEqual({
                userId: targetId,
                banned: true,
                banExpires: new Date(expiresAt),
                revokedSessionCount: 3
            });
            expect(withServiceTransactionMock).toHaveBeenCalledTimes(1);
            expect(asMock(userModelMock.update)).toHaveBeenCalledWith(
                { id: targetId },
                { banned: true, banReason: 'Spam', banExpires: new Date(expiresAt) },
                FAKE_TX
            );
            expect(revokeUserSessionsMock).toHaveBeenCalledWith({ userId: targetId, tx: FAKE_TX });
        });

        it('stores a permanent ban as banExpires null', async () => {
            // Act
            const result = await service.banUser({
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expectSuccess(result);
            expect(result.data?.banExpires).toBeNull();
            expect(asMock(userModelMock.update)).toHaveBeenCalledWith(
                { id: targetId },
                { banned: true, banReason: 'Spam', banExpires: null },
                FAKE_TX
            );
        });

        it('is idempotent: re-banning updates reason and expiry and revokes again', async () => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(
                createUser({ id: targetId, deletedAt: null, banned: true, banReason: 'Old' })
            );
            revokeUserSessionsMock.mockResolvedValue({ revokedCount: 0 });

            // Act
            const result = await service.banUser({
                actor: blocker,
                userId: targetId,
                reason: 'New reason'
            });

            // Assert
            expectSuccess(result);
            expect(result.data?.revokedSessionCount).toBe(0);
            expect(asMock(userModelMock.update)).toHaveBeenCalledWith(
                { id: targetId },
                { banned: true, banReason: 'New reason', banExpires: null },
                FAKE_TX
            );
            expect(revokeUserSessionsMock).toHaveBeenCalledTimes(1);
        });

        it('joins the caller transaction instead of opening one', async () => {
            // Arrange
            const callerTx = { __callerTx: true };

            // Act
            await service.banUser({
                actor: blocker,
                userId: targetId,
                reason: 'Spam',
                ctx: { tx: callerTx as never }
            });

            // Assert
            expect(withServiceTransactionMock).not.toHaveBeenCalled();
            expect(revokeUserSessionsMock).toHaveBeenCalledWith({ userId: targetId, tx: callerTx });
        });

        it('fails the whole call when the revocation fails, so the ban rolls back', async () => {
            // Arrange
            revokeUserSessionsMock.mockRejectedValue(new Error('connection reset'));

            // Act
            const result = await service.banUser({
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert: the transaction callback rejected (a real one rolls back)
            // and the caller sees a 500, never a half-applied success.
            expectInternalError(result);
            expect(withServiceTransactionMock).toHaveBeenCalledTimes(1);
            await expect(withServiceTransactionMock.mock.results[0]?.value).rejects.toThrow(
                'connection reset'
            );
        });

        it('refuses an actor without USER_BLOCK with FORBIDDEN, before validating input', async () => {
            // Act: invalid body on purpose; the permission must win (403 before 400).
            const result = await service.banUser({
                actor: clientManager,
                userId: 'not-a-uuid',
                reason: ''
            });

            // Assert
            expectForbiddenError(result);
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
        });

        it.each([
            ['a non-UUID id', { userId: 'abc', reason: 'Spam' }],
            ['an empty reason', { userId: targetId, reason: '' }],
            [
                'a past expiry',
                { userId: targetId, reason: 'Spam', expiresAt: '2000-01-01T00:00:00.000Z' }
            ]
        ])('answers VALIDATION_ERROR for %s', async (_label, input) => {
            // Act
            const result = await service.banUser({ actor: blocker, ...input });

            // Assert
            expectValidationError(result);
            expect(result.error?.reason).toBeUndefined();
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });

        it.each([
            ['missing', null],
            ['soft-deleted', createUser({ deletedAt: new Date() })]
        ])('answers NOT_FOUND for a %s user', async (_label, row) => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(row);

            // Act
            const result = await service.banUser({
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expectNotFoundError(result);
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
        });

        it('refuses a self-ban with VALIDATION_ERROR reason CANNOT_BAN_SELF', async () => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(
                createUser({ id: blocker.id, deletedAt: null })
            );

            // Act
            const result = await service.banUser({
                actor: blocker,
                userId: blocker.id,
                reason: 'Oops'
            });

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(result.error?.reason).toBe('CANNOT_BAN_SELF');
            expect(result.error?.details).toEqual({ reason: 'CANNOT_BAN_SELF' });
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
        });
    });

    describe('unbanUser', () => {
        it('clears the three ban columns and leaves sessions alone', async () => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(
                createUser({ id: targetId, deletedAt: null, banned: true, banReason: 'Spam' })
            );

            // Act
            const result = await service.unbanUser({ actor: blocker, userId: targetId });

            // Assert
            expectSuccess(result);
            expect(result.data).toEqual({
                userId: targetId,
                banned: false,
                banExpires: null,
                revokedSessionCount: 0
            });
            expect(asMock(userModelMock.update)).toHaveBeenCalledWith(
                { id: targetId },
                { banned: false, banReason: null, banExpires: null },
                undefined
            );
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
        });

        it('refuses an actor without USER_BLOCK with FORBIDDEN', async () => {
            // Act
            const result = await service.unbanUser({ actor: clientManager, userId: targetId });

            // Assert
            expectForbiddenError(result);
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });

        it('answers VALIDATION_ERROR for a non-UUID id', async () => {
            // Act
            const result = await service.unbanUser({ actor: blocker, userId: 'abc' });

            // Assert
            expectValidationError(result);
        });

        it('answers NOT_FOUND for a soft-deleted user', async () => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(
                createUser({ id: targetId, deletedAt: new Date() })
            );

            // Act
            const result = await service.unbanUser({ actor: blocker, userId: targetId });

            // Assert
            expectNotFoundError(result);
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });
    });
});
