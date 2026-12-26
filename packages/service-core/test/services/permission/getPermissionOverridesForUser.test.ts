import type { RRolePermissionModel, RUserPermissionModel, UserModel } from '@repo/db';
import {
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode,
    TRUSTED_EDITOR_PERMISSIONS,
    type UserIdType
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionService } from '../../../src/services/permission/permission.service';
import { createActor } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

// HOS-296: the SUPER_ADMIN guard and the `fromRole` computation read the target
// user's hats from `user_role` through this primitive — the `users` row the
// model mock returns no longer carries a role at all.
const getUserRolesMock = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
vi.mock('../../../src/services/user-role/user-role.service.js', () => ({
    getUserRoles: getUserRolesMock
}));

const userId = getMockId('user', 'user-1') as UserIdType;
const validInput = { userId };

describe('PermissionService.getPermissionOverridesForUser', () => {
    let service: PermissionService;
    let rolePermissionModelMock: ReturnType<typeof createModelMock>;
    let userPermissionModelMock: ReturnType<typeof createModelMock>;
    let userModelMock: ReturnType<typeof createModelMock>;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    let actor: ReturnType<typeof createActor>;

    beforeEach(() => {
        vi.clearAllMocks();
        getUserRolesMock.mockResolvedValue([RoleEnum.EDITOR]);
        rolePermissionModelMock = createModelMock(['findAll', 'findAllRows']);
        userPermissionModelMock = createModelMock(['findAllRows']);
        rolePermissionModelMock.findAllRows.mockResolvedValue([]);
        userPermissionModelMock.findAllRows.mockResolvedValue([]);
        userModelMock = createModelMock(['findById']);
        userModelMock.findById.mockResolvedValue({ id: userId });
        loggerMock = createLoggerMock();
        service = new PermissionService(
            { logger: loggerMock },
            {
                rolePermissionModel: rolePermissionModelMock as unknown as RRolePermissionModel,
                userPermissionModel: userPermissionModelMock as unknown as RUserPermissionModel,
                userModel: userModelMock as unknown as UserModel
            }
        );
        actor = createActor({ permissions: [PermissionEnum.PERMISSION_VIEW] });
    });

    it('should return overrides split by effect plus the role permissions', async () => {
        userPermissionModelMock.findAllRows.mockResolvedValue([
            { userId, permission: PermissionEnum.POST_CREATE, effect: 'grant' },
            { userId, permission: PermissionEnum.USER_DELETE, effect: 'deny' }
        ]);
        rolePermissionModelMock.findAllRows.mockResolvedValue([
            { role: RoleEnum.EDITOR, permission: PermissionEnum.USER_CREATE },
            { role: RoleEnum.EDITOR, permission: PermissionEnum.USER_DELETE }
        ]);

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.error).toBeUndefined();
        expect(result.data).toEqual({
            fromRole: [PermissionEnum.USER_CREATE, PermissionEnum.USER_DELETE],
            grantOverrides: [PermissionEnum.POST_CREATE],
            denyOverrides: [PermissionEnum.USER_DELETE],
            isTrustedEditor: false
        });
        expect(rolePermissionModelMock.findAllRows).toHaveBeenCalledWith({
            where: { role: RoleEnum.EDITOR },
            maxRows: 2000,
            sortBy: 'permission'
        });
    });

    it('includes all 308 inherited ADMIN permissions rather than the first 20', async () => {
        const permissions = Object.values(PermissionEnum).slice(0, 308);
        const rows = permissions.map((permission) => ({ role: RoleEnum.ADMIN, permission }));
        getUserRolesMock.mockResolvedValue([RoleEnum.ADMIN]);
        rolePermissionModelMock.findAll.mockImplementation(
            async (_where, options?: { pageSize?: number }) => ({
                items: rows.slice(0, Math.min(options?.pageSize ?? 20, 200)),
                total: rows.length
            })
        );
        rolePermissionModelMock.findAllRows.mockResolvedValue(rows);

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.error).toBeUndefined();
        expect(result.data?.fromRole).toEqual(permissions);
    });

    it('should return empty buckets when the user has no overrides', async () => {
        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.data).toEqual({
            fromRole: [],
            grantOverrides: [],
            denyOverrides: [],
            isTrustedEditor: false
        });
    });

    // HOS-374 OQ-1: the flag is DERIVED from TRUSTED_EDITOR_PERMISSIONS, so it
    // must flip only when the whole bundle is present as `grant`.
    it('should report isTrustedEditor: true when all four trusted-editor grants are present', async () => {
        userPermissionModelMock.findAllRows.mockResolvedValue(
            TRUSTED_EDITOR_PERMISSIONS.map((permission) => ({
                userId,
                permission,
                effect: 'grant'
            }))
        );

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.data?.isTrustedEditor).toBe(true);
    });

    it('should report isTrustedEditor: false when one of the four is missing', async () => {
        userPermissionModelMock.findAllRows.mockResolvedValue(
            TRUSTED_EDITOR_PERMISSIONS.slice(0, -1).map((permission) => ({
                userId,
                permission,
                effect: 'grant'
            }))
        );

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.data?.isTrustedEditor).toBe(false);
    });

    it('should report isTrustedEditor: false when one of the four is a deny override', async () => {
        userPermissionModelMock.findAllRows.mockResolvedValue(
            TRUSTED_EDITOR_PERMISSIONS.map((permission, index) => ({
                userId,
                permission,
                effect: index === 2 ? 'deny' : 'grant'
            }))
        );

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.data?.isTrustedEditor).toBe(false);
    });

    it('should return FORBIDDEN when the actor lacks PERMISSION_VIEW', async () => {
        actor = createActor({ permissions: [] });

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(result.data).toBeUndefined();
    });

    it('should return NOT_FOUND when the target user does not exist', async () => {
        userModelMock.findById.mockResolvedValue(null);

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.data).toBeUndefined();
    });
    // Regression (HOS-374): `BaseModelImpl.findAll` ALWAYS paginates and
    // defaults to 20 rows when no `pageSize` is passed. `PermissionEnum` has
    // ~750 values, so a user can easily hold more overrides than one default
    // page returns. Reading a single unsized page silently dropped the rest —
    // tolerable while it only fed a display list, but `isTrustedEditor` is now
    // DERIVED from that list, so a truncated page reports a trusted editor as
    // NOT trusted and the admin toggle shows the opposite of the truth.
    //
    it('reads all overrides in one query, including trusted-editor grants after 200 rows', async () => {
        const filler = Object.values(PermissionEnum)
            .filter(
                (permission) =>
                    !TRUSTED_EDITOR_PERMISSIONS.some((trusted) => trusted === permission)
            )
            .slice(0, 201)
            .map((permission) => ({
                userId,
                permission,
                effect: 'grant'
            }));
        const backing = [
            ...filler,
            ...TRUSTED_EDITOR_PERMISSIONS.map((permission) => ({
                userId,
                permission,
                effect: 'grant'
            }))
        ];

        userPermissionModelMock.findAllRows.mockResolvedValue(backing);

        const result = await service.getPermissionOverridesForUser(actor, validInput);

        expect(result.error).toBeUndefined();
        expect(result.data?.grantOverrides).toHaveLength(backing.length);
        expect(result.data?.isTrustedEditor).toBe(true);
        expect(userPermissionModelMock.findAllRows).toHaveBeenCalledExactlyOnceWith({
            where: { userId },
            maxRows: 2000,
            sortBy: 'permission'
        });
    });
});
