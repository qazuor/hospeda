/**
 * @file user.internal-account.test.ts
 *
 * `UserService.setInternalAccount` (HOS-3026): the ONLY write path of
 * `users.is_internal_account`.
 *
 * - Permission `MANAGE_USERS`, checked before the input is validated, so the
 *   route order is 403 → 400 → 404.
 * - The model records the actor as the one who set the flag.
 * - A missing or deleted user is NOT_FOUND.
 * - A privileged account follows the rule of editing, banning and deleting it (HOS-4498).
 */

import { UserModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { UserService } from '../../../src/services/user/user.service';
import { createActor } from '../../factories/actorFactory';
import { createUser } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectForbiddenError,
    expectNotFoundError,
    expectSuccess,
    expectValidationError
} from '../../helpers/assertions';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as Mock;

describe('UserService.setInternalAccount (HOS-3026)', () => {
    let service: UserService;
    let userModelMock: UserModel;
    const readTargetPermissions = vi.fn();
    const targetId = getMockId('user', 'target') as string;
    const markedAt = new Date('2026-12-13T12:00:00.000Z');
    const manager = createActor({
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.MANAGE_USERS]
    });
    const editorOfProfiles = createActor({
        roles: [RoleEnum.CLIENT_MANAGER],
        permissions: [PermissionEnum.USER_READ_ALL, PermissionEnum.USER_UPDATE_ANY]
    });

    beforeEach(() => {
        userModelMock = createTypedModelMock(UserModel, ['findById', 'setInternalAccount']);
        readTargetPermissions.mockReset();
        readTargetPermissions.mockResolvedValue({ permissions: new Set<string>() });
        asMock(userModelMock.findById).mockResolvedValue(
            createUser({ id: targetId, deletedAt: null })
        );
        asMock(userModelMock.setInternalAccount).mockImplementation(
            async (input: { readonly internal: boolean; readonly markedById: string }) => ({
                marker: {
                    isInternalAccount: input.internal,
                    internalAccountMarkedAt: markedAt,
                    internalAccountMarkedById: input.markedById
                },
                changed: true
            })
        );
        service = new UserService(
            { logger: createLoggerMock(), readTargetPermissions },
            userModelMock
        );
    });

    it.each([true, false])('sets internal=%s and records the actor', async (internal) => {
        // Act
        const result = await service.setInternalAccount({
            actor: manager,
            userId: targetId,
            internal
        });

        // Assert
        expectSuccess(result);
        expect(result.data).toEqual({
            userId: targetId,
            isInternalAccount: internal,
            internalAccountMarkedAt: markedAt,
            internalAccountMarkedById: manager.id,
            changed: true
        });
        expect(asMock(userModelMock.setInternalAccount)).toHaveBeenCalledWith(
            expect.objectContaining({ userId: targetId, internal, markedById: manager.id })
        );
    });

    it('reports a no-op with changed: false', async () => {
        // Arrange
        const otherAdmin = getMockId('user', 'other-admin') as string;
        asMock(userModelMock.setInternalAccount).mockResolvedValue({
            marker: {
                isInternalAccount: true,
                internalAccountMarkedAt: markedAt,
                internalAccountMarkedById: otherAdmin
            },
            changed: false
        });

        // Act
        const result = await service.setInternalAccount({
            actor: manager,
            userId: targetId,
            internal: true
        });

        // Assert: the stored marker, untouched.
        expectSuccess(result);
        expect(result.data).toEqual({
            userId: targetId,
            isInternalAccount: true,
            internalAccountMarkedAt: markedAt,
            internalAccountMarkedById: otherAdmin,
            changed: false
        });
    });

    it('FORBIDDEN without MANAGE_USERS (USER_UPDATE_ANY is not enough), before validation', async () => {
        // Act
        const result = await service.setInternalAccount({
            actor: editorOfProfiles,
            userId: 'not-a-uuid',
            internal: true
        });

        // Assert
        expectForbiddenError(result);
        expect(asMock(userModelMock.setInternalAccount)).not.toHaveBeenCalled();
    });

    it('VALIDATION_ERROR for a non-UUID id', async () => {
        // Act
        const result = await service.setInternalAccount({
            actor: manager,
            userId: 'not-a-uuid',
            internal: true
        });

        // Assert
        expectValidationError(result);
        expect(asMock(userModelMock.setInternalAccount)).not.toHaveBeenCalled();
    });

    it('NOT_FOUND when the model finds no live user', async () => {
        // Arrange
        asMock(userModelMock.setInternalAccount).mockResolvedValue(null);

        // Act
        const result = await service.setInternalAccount({
            actor: manager,
            userId: targetId,
            internal: true
        });

        // Assert
        expectNotFoundError(result);
    });

    it('NOT_FOUND for a missing or deleted user, before reading its permissions', async () => {
        for (const found of [null, createUser({ id: targetId, deletedAt: new Date() })]) {
            asMock(userModelMock.findById).mockResolvedValue(found);

            const result = await service.setInternalAccount({
                actor: manager,
                userId: targetId,
                internal: true
            });

            expectNotFoundError(result);
        }
        expect(readTargetPermissions).not.toHaveBeenCalled();
        expect(asMock(userModelMock.setInternalAccount)).not.toHaveBeenCalled();
    });

    it.each([
        [PermissionEnum.USER_BLOCK, 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED'],
        [PermissionEnum.ACCOUNT_ACT_AS, 'SUBJECT_OUTRANKS_ACTOR']
    ])('refuses a target holding %s with %s (HOS-4498)', async (permission, reason) => {
        // Arrange
        readTargetPermissions.mockResolvedValue({ permissions: new Set([permission]) });

        // Act
        const results = [
            await service.setInternalAccount({ actor: manager, userId: targetId, internal: true }),
            await service.setInternalAccount({ actor: manager, userId: targetId, internal: false })
        ];

        // Assert
        for (const result of results) {
            expectForbiddenError(result);
            expect(result.error?.reason).toBe(reason);
        }
        expect(asMock(userModelMock.setInternalAccount)).not.toHaveBeenCalled();
    });

    it('lets the actor mark its own account', async () => {
        readTargetPermissions.mockResolvedValue({
            permissions: new Set([PermissionEnum.USER_BLOCK])
        });

        expectSuccess(
            await service.setInternalAccount({
                actor: manager,
                userId: manager.id,
                internal: true
            })
        );
    });
});
