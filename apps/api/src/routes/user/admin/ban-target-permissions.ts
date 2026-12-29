/**
 * The target-permission reader of the ban, delete, restore and edit routes (HOS-2766 D-10,
 * HOS-4437, HOS-4498).
 *
 * `UserService.banUser` / `unbanUser` / `softDeleteAccount` / `restoreAccount` / `update` /
 * `setInternalAccount` refuse a target who can block users
 * unless the actor holds `USER_BLOCK_PRIVILEGED`. They ask the caller for the
 * target's EFFECTIVE set through a port; this module is that port. It reads
 * through the ONE resolver the actor middleware uses
 * (`resolveEffectivePermissions`: SUPER_ADMIN short-circuit, role union,
 * grant/deny overrides), uncached, so a stale cache never lets a fresh ADMIN
 * grant slip past. A failed read throws and the ban fails closed.
 *
 * @module routes/user/admin/ban-target-permissions
 */

import type { ReadTargetPermissions } from '@repo/service-core';
import { getUserRoles } from '@repo/service-core';
import { resolveEffectivePermissions } from '../../../middlewares/actor';

/**
 * Reads the effective permissions of the target of a ban, an unban, a deletion, a restore or an edition.
 *
 * @param input - `{ userId, ctx? }`; a supplied `ctx.tx` is joined by the role read.
 * @returns `{ permissions }`, the target's effective set.
 * @throws When the role or permission read fails.
 */
export const readBanTargetPermissions: ReadTargetPermissions = async ({ userId, ctx }) => {
    const roles = await getUserRoles({ userId, ctx });
    const { permissions } = await resolveEffectivePermissions({
        userId,
        roles,
        read: 'uncached'
    });
    return { permissions: new Set<string>(permissions) };
};
