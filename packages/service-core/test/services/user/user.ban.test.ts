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
 * - D-10: a target who can block users (holds `USER_BLOCK` or
 *   `USER_BLOCK_PRIVILEGED`) is banned or unbanned only by an actor holding
 *   `USER_BLOCK_PRIVILEGED`: FORBIDDEN reason
 *   `TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`, after the self-ban rule. The
 *   target's set comes from the caller's `readTargetPermissions` port.
 */

import { UserModel } from '@repo/db';
import {
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode,
    SUPER_ADMIN_ONLY_PERMISSIONS
} from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

const {
    assertNotLastSuperAdminMock,
    lockBanStateMock,
    revokeUserSessionsMock,
    withServiceTransactionMock,
    FAKE_TX
} = vi.hoisted(() => {
    const FAKE_TX = { __fakeTx: true };
    return {
        FAKE_TX,
        assertNotLastSuperAdminMock: vi.fn(),
        lockBanStateMock: vi.fn(),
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
vi.mock('../../../src/services/user/user.last-super-admin', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    assertNotLastSuperAdmin: assertNotLastSuperAdminMock
}));
vi.mock('../../../src/services/user/user.ban-changes', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    lockBanState: lockBanStateMock
}));
vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: withServiceTransactionMock
}));

import { UserService } from '../../../src/services/user/user.service';
import { ServiceError } from '../../../src/types';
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
    const superAdmin = createActor({
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.USER_BLOCK, ...SUPER_ADMIN_ONLY_PERMISSIONS]
    });
    const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    /** Target permission sets, as the effective-permission resolver returns them. */
    const PLAIN_TARGET: ReadonlySet<string> = new Set([PermissionEnum.USER_UPDATE_PROFILE]);
    const ADMIN_TARGET: ReadonlySet<string> = new Set([
        PermissionEnum.USER_READ_ALL,
        PermissionEnum.USER_BLOCK
    ]);
    const SUPER_ADMIN_TARGET: ReadonlySet<string> = new Set(Object.values(PermissionEnum));
    const readTargetPermissions = vi.fn();
    const NOT_BANNED = { banned: null, banReason: null, banExpires: null };

    beforeEach(() => {
        vi.clearAllMocks();
        readTargetPermissions.mockResolvedValue({ permissions: PLAIN_TARGET });
        revokeUserSessionsMock.mockResolvedValue({ revokedCount: 3 });
        lockBanStateMock.mockResolvedValue(NOT_BANNED);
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
                readTargetPermissions,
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
                revokedSessionCount: 3,
                changedFields: ['banned', 'banReason', 'banExpires']
            });
            expect(withServiceTransactionMock).toHaveBeenCalledTimes(1);
            expect(asMock(userModelMock.update)).toHaveBeenCalledWith(
                { id: targetId },
                { banned: true, banReason: 'Spam', banExpires: new Date(expiresAt) },
                FAKE_TX
            );
            expect(revokeUserSessionsMock).toHaveBeenCalledWith({ userId: targetId, tx: FAKE_TX });
        });

        it('refuses the last active SUPER_ADMIN before writing, in the same transaction (HOS-4437)', async () => {
            // Arrange
            assertNotLastSuperAdminMock.mockRejectedValueOnce(
                new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'last',
                    undefined,
                    'CANNOT_BAN_LAST_SUPER_ADMIN'
                )
            );

            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: superAdmin,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expect(result.error?.reason).toBe('CANNOT_BAN_LAST_SUPER_ADMIN');
            expect(assertNotLastSuperAdminMock).toHaveBeenCalledWith({
                tx: FAKE_TX,
                userId: targetId,
                reason: 'CANNOT_BAN_LAST_SUPER_ADMIN'
            });
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
        });

        it('stores a permanent ban as banExpires null', async () => {
            // Act
            const result = await service.banUser({
                readTargetPermissions,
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
                readTargetPermissions,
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

        it('names only the columns that changed, read before the update (HOS-4166)', async () => {
            // Arrange
            const expiresAt = future();
            const target = { readTargetPermissions, actor: blocker, userId: targetId };
            lockBanStateMock.mockResolvedValue({
                banned: true,
                banReason: 'Spam',
                banExpires: new Date(expiresAt)
            });

            // Act
            const same = await service.banUser({ ...target, reason: 'Spam', expiresAt });
            const otherReason = await service.banUser({ ...target, reason: 'Abuse', expiresAt });
            const permanent = await service.banUser({ ...target, reason: 'Spam' });

            // Assert
            expect(same.data?.changedFields).toEqual([]);
            expect(otherReason.data?.changedFields).toEqual(['banReason']);
            expect(permanent.data?.changedFields).toEqual(['banExpires']);
            const [readAt] = lockBanStateMock.mock.invocationCallOrder;
            const [writtenAt] = asMock(userModelMock.update).mock.invocationCallOrder;
            expect(readAt).toBeLessThan(writtenAt ?? 0);
        });

        it('joins the caller transaction instead of opening one', async () => {
            // Arrange
            const callerTx = { __callerTx: true };

            // Act
            await service.banUser({
                readTargetPermissions,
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
                readTargetPermissions,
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
                readTargetPermissions,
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
            const result = await service.banUser({
                readTargetPermissions,
                actor: blocker,
                ...input
            });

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
                readTargetPermissions,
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
                readTargetPermissions,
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
            lockBanStateMock.mockResolvedValue({ ...NOT_BANNED, banned: true, banReason: 'Spam' });

            // Act
            const result = await service.unbanUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId
            });

            // Assert
            expectSuccess(result);
            expect(result.data).toEqual({
                userId: targetId,
                banned: false,
                banExpires: null,
                revokedSessionCount: 0,
                changedFields: ['banned', 'banReason']
            });
            expect(asMock(userModelMock.update)).toHaveBeenCalledWith(
                { id: targetId },
                { banned: false, banReason: null, banExpires: null },
                FAKE_TX
            );
            expect(lockBanStateMock).toHaveBeenCalledWith({ tx: FAKE_TX, userId: targetId });
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
        });

        it('refuses an actor without USER_BLOCK with FORBIDDEN', async () => {
            // Act
            const result = await service.unbanUser({
                readTargetPermissions,
                actor: clientManager,
                userId: targetId
            });

            // Assert
            expectForbiddenError(result);
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });

        it('names no column when the user was not banned (HOS-4166)', async () => {
            for (const banned of [null, false]) {
                lockBanStateMock.mockResolvedValue({ ...NOT_BANNED, banned });

                const result = await service.unbanUser({
                    readTargetPermissions,
                    actor: blocker,
                    userId: targetId
                });

                expect(result.data?.changedFields).toEqual([]);
            }
        });

        it('answers VALIDATION_ERROR for a non-UUID id', async () => {
            // Act
            const result = await service.unbanUser({
                readTargetPermissions,
                actor: blocker,
                userId: 'abc'
            });

            // Assert
            expectValidationError(result);
        });

        it('answers NOT_FOUND for a soft-deleted user', async () => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(
                createUser({ id: targetId, deletedAt: new Date() })
            );

            // Act
            const result = await service.unbanUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId
            });

            // Assert
            expectNotFoundError(result);
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });
    });
    describe('privileged target (D-10)', () => {
        it.each([
            ['an ADMIN', ADMIN_TARGET],
            ['a SUPER_ADMIN', SUPER_ADMIN_TARGET],
            [
                'a user granted USER_BLOCK_PRIVILEGED alone',
                new Set([PermissionEnum.USER_BLOCK_PRIVILEGED])
            ]
        ])('refuses an actor without USER_BLOCK_PRIVILEGED banning %s', async (_label, target) => {
            // Arrange
            readTargetPermissions.mockResolvedValue({ permissions: target });

            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expectForbiddenError(result);
            expect(result.error?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
            expect(readTargetPermissions).toHaveBeenCalledWith(
                expect.objectContaining({ userId: targetId })
            );
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
            expect(revokeUserSessionsMock).not.toHaveBeenCalled();
            expect(withServiceTransactionMock).not.toHaveBeenCalled();
        });

        it.each([
            ['an ADMIN', ADMIN_TARGET],
            ['a SUPER_ADMIN', SUPER_ADMIN_TARGET]
        ])('refuses an actor without USER_BLOCK_PRIVILEGED unbanning %s', async (_label, target) => {
            // Arrange
            readTargetPermissions.mockResolvedValue({ permissions: target });

            // Act
            const result = await service.unbanUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId
            });

            // Assert
            expectForbiddenError(result);
            expect(result.error?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });

        it('lets an actor holding USER_BLOCK_PRIVILEGED ban an ADMIN', async () => {
            // Arrange
            readTargetPermissions.mockResolvedValue({ permissions: ADMIN_TARGET });

            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: superAdmin,
                userId: targetId,
                reason: 'Compromised account'
            });

            // Assert
            expectSuccess(result);
            expect(result.data?.banned).toBe(true);
            expect(revokeUserSessionsMock).toHaveBeenCalledWith({ userId: targetId, tx: FAKE_TX });
        });

        it('lets an actor holding USER_BLOCK_PRIVILEGED unban an ADMIN', async () => {
            // Arrange
            readTargetPermissions.mockResolvedValue({ permissions: ADMIN_TARGET });

            // Act
            const result = await service.unbanUser({
                readTargetPermissions,
                actor: superAdmin,
                userId: targetId
            });

            // Assert
            expectSuccess(result);
            expect(result.data?.banned).toBe(false);
        });

        it('lets a USER_BLOCK actor ban a plain user without USER_BLOCK_PRIVILEGED', async () => {
            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expectSuccess(result);
            expect(readTargetPermissions).toHaveBeenCalledTimes(1);
        });

        it.each([
            'banUser',
            'unbanUser'
        ] as const)('%s refuses a target granted a reserved permission the actor lacks (HOS-4498)', async (operation) => {
            // Arrange
            readTargetPermissions.mockResolvedValue({
                permissions: new Set([PermissionEnum.ACCOUNT_ACT_AS])
            });

            // Act
            const target = { readTargetPermissions, actor: blocker, userId: targetId };
            const result =
                operation === 'banUser'
                    ? await service.banUser({ ...target, reason: 'Spam' })
                    : await service.unbanUser(target);

            // Assert
            expectForbiddenError(result);
            expect(result.error?.reason).toBe('SUBJECT_OUTRANKS_ACTOR');
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });

        it('checks the self-ban rule before the privileged-target rule', async () => {
            // Arrange: the actor is privileged-looking and targets itself.
            readTargetPermissions.mockResolvedValue({ permissions: ADMIN_TARGET });
            asMock(userModelMock.findById).mockResolvedValue(
                createUser({ id: blocker.id, deletedAt: null })
            );

            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: blocker,
                userId: blocker.id,
                reason: 'Oops'
            });

            // Assert
            expect(result.error?.reason).toBe('CANNOT_BAN_SELF');
            expect(readTargetPermissions).not.toHaveBeenCalled();
        });

        it('answers NOT_FOUND before reading the target permissions', async () => {
            // Arrange
            asMock(userModelMock.findById).mockResolvedValue(null);

            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expectNotFoundError(result);
            expect(readTargetPermissions).not.toHaveBeenCalled();
        });

        it('fails closed when the target permission read fails', async () => {
            // Arrange
            readTargetPermissions.mockRejectedValue(new Error('db down'));

            // Act
            const result = await service.banUser({
                readTargetPermissions,
                actor: blocker,
                userId: targetId,
                reason: 'Spam'
            });

            // Assert
            expectInternalError(result);
            expect(asMock(userModelMock.update)).not.toHaveBeenCalled();
        });
    });
});
