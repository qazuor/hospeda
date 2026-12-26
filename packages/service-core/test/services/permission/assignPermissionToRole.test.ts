import type { RRolePermissionModel, RUserPermissionModel } from '@repo/db';
import {
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode,
    SUPER_ADMIN_EXCLUSIVE_PERMISSIONS,
    SUPER_ADMIN_ONLY_PERMISSION_REASON
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionService } from '../../../src/services/permission/permission.service';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

// Arrange
const validInput = {
    role: RoleEnum.ADMIN,
    permission: PermissionEnum.USER_CREATE
};

describe('PermissionService.assignPermissionToRole', () => {
    let service: PermissionService;
    let rolePermissionModelMock: ReturnType<typeof createModelMock>;
    let userPermissionModelMock: ReturnType<typeof createModelMock>;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    let actor: ReturnType<typeof createActor>;

    beforeEach(() => {
        rolePermissionModelMock = createModelMock(['findOne', 'create']);
        userPermissionModelMock = createModelMock([]);
        loggerMock = createLoggerMock();
        service = new PermissionService(
            { logger: loggerMock },
            {
                rolePermissionModel: rolePermissionModelMock as unknown as RRolePermissionModel,
                userPermissionModel: userPermissionModelMock as unknown as RUserPermissionModel
            }
        );
        actor = createActor({ permissions: [PermissionEnum.PERMISSION_ASSIGN] });
        vi.clearAllMocks();
    });

    it('should assign permission to role when valid', async () => {
        rolePermissionModelMock.findOne.mockResolvedValue(undefined);
        rolePermissionModelMock.create.mockResolvedValue({ ...validInput });
        const result = await service.assignPermissionToRole(actor, validInput);
        expect(result.data).toEqual({ assigned: true });
        expect(result.error).toBeUndefined();
    });

    it('should return assigned: false if already assigned', async () => {
        rolePermissionModelMock.findOne.mockResolvedValue({ ...validInput });
        const result = await service.assignPermissionToRole(actor, validInput);
        expect(result.data).toEqual({ assigned: false });
        expect(result.error).toBeUndefined();
    });

    it.each(
        SUPER_ADMIN_EXCLUSIVE_PERMISSIONS
    )('rejects direct %s assignments for every role', async (permission) => {
        for (const role of [RoleEnum.CLIENT_MANAGER, RoleEnum.ADMIN, RoleEnum.SUPER_ADMIN]) {
            const result = await service.assignPermissionToRole(actor, { role, permission });
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(result.error?.reason).toBe(SUPER_ADMIN_ONLY_PERMISSION_REASON);
        }
        expect(rolePermissionModelMock.create).not.toHaveBeenCalled();
    });

    it('HOS-2766 D-10: refuses granting user.block.privileged to ADMIN', async () => {
        const result = await service.assignPermissionToRole(actor, {
            role: RoleEnum.ADMIN,
            permission: PermissionEnum.USER_BLOCK_PRIVILEGED
        });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe(SUPER_ADMIN_ONLY_PERMISSION_REASON);
        expect(rolePermissionModelMock.create).not.toHaveBeenCalled();
    });

    it('HOS-2211 AC-10.5: assigns billing.manageAgreements to a role other than SUPER_ADMIN', async () => {
        rolePermissionModelMock.findOne.mockResolvedValue(undefined);
        rolePermissionModelMock.create.mockResolvedValue({});

        const result = await service.assignPermissionToRole(actor, {
            role: RoleEnum.ADMIN,
            permission: PermissionEnum.BILLING_MANAGE_AGREEMENTS
        });

        expect(result.data).toEqual({ assigned: true });
        expect(rolePermissionModelMock.create).toHaveBeenCalledOnce();
    });

    it('should return FORBIDDEN if actor lacks permission', async () => {
        actor = createActor({ permissions: [] });
        const result = await service.assignPermissionToRole(actor, {
            ...validInput,
            permission: SUPER_ADMIN_EXCLUSIVE_PERMISSIONS[0]
        });
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(result.data).toBeUndefined();
    });

    it('should return VALIDATION_ERROR for invalid input', async () => {
        const invalid: Partial<typeof validInput> = { role: undefined, permission: undefined };
        const result = await service.assignPermissionToRole(actor, invalid as typeof validInput);
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.data).toBeUndefined();
    });

    it('should return INTERNAL_ERROR if model throws', async () => {
        rolePermissionModelMock.findOne.mockRejectedValue(new Error('DB error'));
        const result = await service.assignPermissionToRole(actor, validInput);
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(result.data).toBeUndefined();
    });
});
