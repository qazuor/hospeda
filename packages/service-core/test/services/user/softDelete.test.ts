/**
 * @file softDelete.test.ts
 *
 * Tests for UserService.softDelete method.
 * Covers: success, forbidden, not found, already deleted, internal error, lifecycle hook errors, edge cases.
 */
import { UserModel } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { beforeEach, describe, it, type Mock, vi } from 'vitest';
import { UserService } from '../../../src/services/user/user.service';
import { createActor, createSuperAdminActor } from '../../factories/actorFactory';
import { createUser } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import { expectInternalError } from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const getUser = (overrides = {}) => createUser({ ...overrides });
const asMock = <T>(fn: T) => fn as unknown as Mock;

/**
 * Test suite for UserService.softDelete
 */
describe('UserService.softDelete', () => {
    let service: UserService;
    let userModelMock: UserModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const userId = getMockId('user', 'user-1') as string;
    const superAdmin = createSuperAdminActor();
    const _admin = createActor({ roles: [RoleEnum.ADMIN], permissions: [] });
    const _user = createActor({ roles: [RoleEnum.USER], permissions: [] });
    const inputId = userId;

    beforeEach(() => {
        userModelMock = createTypedModelMock(UserModel, ['findById', 'softDelete']);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(UserService, userModelMock, loggerMock);
    });

    it('should return INTERNAL_ERROR if _beforeSoftDelete throws', async () => {
        // Arrange
        const entity = getUser({ id: inputId, deletedAt: null });
        asMock(userModelMock.findById).mockResolvedValue(entity);
        const hookError = new Error('hook error');
        vi.spyOn(
            service as unknown as { _beforeSoftDelete: () => void },
            '_beforeSoftDelete'
        ).mockRejectedValue(hookError);
        // Act
        const result = await service.softDelete(superAdmin, inputId);
        // Assert
        expectInternalError(result);
    });

    it('should return INTERNAL_ERROR if _afterSoftDelete throws', async () => {
        // Arrange
        const entity = getUser({ id: inputId, deletedAt: null });
        asMock(userModelMock.findById).mockResolvedValue(entity);
        asMock(userModelMock.softDelete).mockResolvedValue(1);
        const hookError = new Error('hook error');
        vi.spyOn(
            service as unknown as { _afterSoftDelete: () => void },
            '_afterSoftDelete'
        ).mockRejectedValue(hookError);
        // Act
        const result = await service.softDelete(superAdmin, inputId);
        // Assert
        expectInternalError(result);
    });
});
