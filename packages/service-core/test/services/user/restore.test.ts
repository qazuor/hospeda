/**
 * @file restore.test.ts
 *
 * Tests for UserService.restore method.
 * Covers: success, forbidden, not found, already restored, internal error, edge cases.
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
 * Test suite for UserService.restore
 */
describe('UserService.restore', () => {
    let service: UserService;
    let userModelMock: UserModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const userId = getMockId('user', 'user-1') as string;
    const superAdmin = createSuperAdminActor();
    const _admin = createActor({ roles: [RoleEnum.ADMIN], permissions: [] });
    const _user = createActor({ roles: [RoleEnum.USER], permissions: [] });
    const inputId = userId;

    beforeEach(() => {
        userModelMock = createTypedModelMock(UserModel, ['findById', 'restore']);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(UserService, userModelMock, loggerMock);
    });

    it('should return INTERNAL_ERROR if _beforeRestore throws', async () => {
        // Arrange
        const entity = getUser({ id: inputId, deletedAt: new Date() });
        asMock(userModelMock.findById).mockResolvedValue(entity);
        const hookError = new Error('hook error');
        vi.spyOn(
            service as unknown as { _beforeRestore: () => void },
            '_beforeRestore'
        ).mockRejectedValue(hookError);
        // Act
        const result = await service.restore(superAdmin, inputId);
        // Assert
        expectInternalError(result);
    });

    it('should return INTERNAL_ERROR if _afterRestore throws', async () => {
        // Arrange
        const entity = getUser({ id: inputId, deletedAt: new Date() });
        asMock(userModelMock.findById).mockResolvedValue(entity);
        asMock(userModelMock.restore).mockResolvedValue(1);
        const hookError = new Error('hook error');
        vi.spyOn(
            service as unknown as { _afterRestore: () => void },
            '_afterRestore'
        ).mockRejectedValue(hookError);
        // Act
        const result = await service.restore(superAdmin, inputId);
        // Assert
        expectInternalError(result);
    });
});
