/**
 * `readBanTargetPermissions` (HOS-2766 D-10): the port the ban routes hand to
 * `UserService.banUser` / `unbanUser`. It must read the target's set through
 * the ONE effective-permission resolver the actor middleware uses, uncached,
 * and let a failed read throw (the ban then fails closed).
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getUserRolesMock, resolveEffectivePermissionsMock } = vi.hoisted(() => ({
    getUserRolesMock: vi.fn(),
    resolveEffectivePermissionsMock: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getUserRoles: getUserRolesMock
}));
vi.mock('../../../../src/middlewares/actor', () => ({
    resolveEffectivePermissions: resolveEffectivePermissionsMock
}));

import { readBanTargetPermissions } from '../../../../src/routes/user/admin/ban-target-permissions';

describe('readBanTargetPermissions (HOS-2766 D-10)', () => {
    const userId = '33333333-3333-4333-8333-333333333333';

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('reads the held roles, then the effective set uncached, and returns it as a set', async () => {
        // Arrange
        const tx = { __tx: true };
        getUserRolesMock.mockResolvedValue([RoleEnum.ADMIN, RoleEnum.USER]);
        resolveEffectivePermissionsMock.mockResolvedValue({
            permissions: [PermissionEnum.USER_BLOCK, PermissionEnum.USER_READ_ALL]
        });

        // Act
        const { permissions } = await readBanTargetPermissions({
            userId,
            ctx: { tx: tx as never }
        });

        // Assert
        expect(getUserRolesMock).toHaveBeenCalledWith({ userId, ctx: { tx } });
        expect(resolveEffectivePermissionsMock).toHaveBeenCalledWith({
            userId,
            roles: [RoleEnum.ADMIN, RoleEnum.USER],
            read: 'uncached'
        });
        expect(permissions).toEqual(
            new Set([PermissionEnum.USER_BLOCK, PermissionEnum.USER_READ_ALL])
        );
    });

    it('lets a failed read throw instead of answering an empty set', async () => {
        // Arrange
        getUserRolesMock.mockResolvedValue([RoleEnum.ADMIN]);
        resolveEffectivePermissionsMock.mockRejectedValue(new Error('db down'));

        // Act / Assert
        await expect(readBanTargetPermissions({ userId })).rejects.toThrow('db down');
    });
});
