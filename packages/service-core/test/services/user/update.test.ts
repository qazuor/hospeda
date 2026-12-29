/**
 * @file update.test.ts
 *
 * Tests for UserService.update and visibility update permissions.
 * Covers: success (self, super admin), forbidden, not found, validation, internal error, edge cases.
 */
import { UserModel } from '@repo/db';
import { PermissionEnum, RoleEnum, VisibilityEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock } from 'vitest';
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
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

// HOS-296: a `User` fixture is NOT an `Actor` any more — `Actor.roles` has no
// counterpart on the entity now that hats live in `user_role`. Actors come from
// the actor factory; the user row carries identity only.
const getActor = (
    role: RoleEnum = RoleEnum.SUPER_ADMIN,
    id: string = getMockId('user') as string
) => createActor({ id, roles: [role], permissions: [] });
const getUser = (overrides = {}) => createUser({ ...overrides });
const asMock = <T>(fn: T) => fn as unknown as Mock;

describe('UserService.update', () => {
    let service: UserService;
    let userModelMock: UserModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const user = getUser({
        id: getMockId('user') as string,
        displayName: 'Original'
    });
    const updateInput = { displayName: 'Updated Name', slug: user.slug };

    beforeEach(() => {
        userModelMock = createTypedModelMock(UserModel, ['findById', 'update']);
        loggerMock = createLoggerMock();
        // The targets of this suite cannot block users: update.privileged-target.test.ts has the rule.
        service = new UserService(
            {
                logger: loggerMock,
                readTargetPermissions: async () => ({ permissions: new Set<string>() })
            },
            userModelMock
        );
    });

    it('should allow self-update (success)', async () => {
        // Arrange
        const actor = createActor({
            id: user.id,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.USER_READ_ALL]
        });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, ...updateInput });
        // Act
        const result = await service.update(actor, user.id, updateInput);
        // Assert
        expectSuccess(result);
        expect(result.data?.displayName).toBe('Updated Name');
    });

    it('allows USER_UPDATE_ANY to update another user without a read grant', async () => {
        // Arrange
        const actor = createActor({
            id: getMockId('user', 'operator') as string,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: [PermissionEnum.USER_UPDATE_ANY]
        });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, ...updateInput });
        // Act
        const result = await service.update(actor, user.id, updateInput);
        // Assert
        expectSuccess(result);
        expect(result.data?.displayName).toBe('Updated Name');
        expect(userModelMock.update).toHaveBeenCalledOnce();
    });

    it('returns FORBIDDEN without writing when the operator only has USER_READ_ALL', async () => {
        // Arrange
        const actor = createActor({
            id: getMockId('user', 'other-user') as string,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.USER_READ_ALL]
        });
        asMock(userModelMock.findById).mockResolvedValue(user);
        // Act
        const result = await service.update(actor, user.id, updateInput);
        // Assert
        expectForbiddenError(result);
        expect(userModelMock.update).not.toHaveBeenCalled();
    });

    it('rejects visibility changes by a read-only operator without writing', async () => {
        const actor = createActor({
            id: getMockId('user', 'other-user') as string,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.USER_READ_ALL]
        });
        asMock(userModelMock.findById).mockResolvedValue(user);

        const result = await service.updateVisibility(actor, user.id, VisibilityEnum.PUBLIC);

        expectForbiddenError(result);
        expect(userModelMock.update).not.toHaveBeenCalled();
    });

    it('should return NOT_FOUND if user does not exist', async () => {
        // Arrange
        const actor = getActor(RoleEnum.SUPER_ADMIN);
        const nonExistentId = getMockId('user') as string;
        asMock(userModelMock.findById).mockResolvedValue(null);
        // Act
        const result = await service.update(actor, nonExistentId, {
            ...updateInput
        });
        // Assert
        expectNotFoundError(result);
    });

    it('should return VALIDATION_ERROR for invalid input', async () => {
        // Arrange
        const actor = getActor(RoleEnum.SUPER_ADMIN);
        asMock(userModelMock.findById).mockResolvedValue(user);
        // Act
        const result = await service.update(actor, user.id, {
            slug: user.slug,
            displayName: ''
        });
        // Assert
        expectValidationError(result);
    });

    it('should return INTERNAL_ERROR if model update fails', async () => {
        // Arrange
        const actor = getActor(RoleEnum.SUPER_ADMIN);
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue(null);
        // Act
        const result = await service.update(actor, user.id, updateInput);
        // Assert
        expectInternalError(result);
    });
});
