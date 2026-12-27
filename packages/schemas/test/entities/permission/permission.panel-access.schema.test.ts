import { describe, expect, it } from 'vitest';
import { PermissionEnum, RoleEnum, withoutPanelAccessForOtherRoles } from '../../../src';

describe('withoutPanelAccessForOtherRoles', () => {
    const permissions = [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.ACCESS_API_ADMIN
    ];

    it.each([
        { roles: [] },
        { roles: [RoleEnum.HOST] },
        { roles: [RoleEnum.EDITOR, RoleEnum.SPONSOR] }
    ])('retains only unrelated permissions for roles %j', ({ roles }) => {
        expect(withoutPanelAccessForOtherRoles({ roles, permissions })).toEqual([
            PermissionEnum.USER_UPDATE_PROFILE
        ]);
    });

    it.each([RoleEnum.ADMIN, RoleEnum.SUPER_ADMIN])('preserves the permissions of %s', (role) => {
        const roles = [RoleEnum.HOST, role];
        expect(withoutPanelAccessForOtherRoles({ roles, permissions })).toEqual(permissions);
        expect(withoutPanelAccessForOtherRoles({ roles, permissions: [] })).toEqual([]);
    });
});
