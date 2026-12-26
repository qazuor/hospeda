import { PermissionEnum } from '../../enums/permission.enum.js';
import { RoleEnum } from '../../enums/role.enum.js';

/** Permissions that give access to the administration surfaces. */
export const PANEL_ACCESS_PERMISSIONS: readonly PermissionEnum[] = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN
];

/** Roles eligible to hold panel access permissions. */
export const PANEL_ACCESS_ROLES: readonly RoleEnum[] = [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN];

/** Stable reason for rejecting an assignment outside the eligible roles. */
export const PANEL_ACCESS_ROLE_ONLY_REASON = 'PANEL_ACCESS_ROLE_ONLY';

/** Removes panel access from ineligible accounts without granting it to eligible accounts. */
export function withoutPanelAccessForOtherRoles({
    permissions,
    roles
}: {
    readonly permissions: readonly PermissionEnum[];
    readonly roles: readonly RoleEnum[];
}): PermissionEnum[] {
    return roles.some((role) => PANEL_ACCESS_ROLES.includes(role))
        ? [...permissions]
        : permissions.filter((permission) => !PANEL_ACCESS_PERMISSIONS.includes(permission));
}
