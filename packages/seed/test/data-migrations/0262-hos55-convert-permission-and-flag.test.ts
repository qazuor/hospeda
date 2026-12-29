import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0262-hos55-convert-permission-and-flag.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

/** Roles whose baseline holds a permission, sorted. */
const holders = (permission: PermissionEnum): string[] =>
    Object.entries(ROLE_PERMISSIONS)
        .filter(([, permissions]) => permissions.includes(permission))
        .map(([role]) => role)
        .sort();

describe('0262 convert permission and accommodation-families flag (HOS-4017)', () => {
    it('is required and additive', () => {
        expect(migration.meta).toMatchObject({ group: 'required', destructive: false });
    });

    it('grants accommodation.convert to the roles of LISTING_LOCATION_EXCEPTION_MANAGE', () => {
        const expected = holders(PermissionEnum.LISTING_LOCATION_EXCEPTION_MANAGE);

        expect(expected).toEqual(['ADMIN', 'SUPER_ADMIN']);
        expect(migration.GRANTS.map(({ role }) => role).sort()).toEqual(expected);
        expect([...new Set(migration.GRANTS.map(({ permission }) => permission))]).toEqual([
            PermissionEnum.ACCOMMODATION_CONVERT
        ]);
    });

    it('gives a fresh database the same grants, and never to HOST (dual-write)', () => {
        const baseline = holders(PermissionEnum.ACCOMMODATION_CONVERT);

        expect(baseline).toEqual(['ADMIN', 'SUPER_ADMIN']);
        expect(baseline).not.toContain('HOST');
    });

    it('creates the flag off, active and with empty lists', () => {
        expect(migration.INITIAL_ACCOMMODATION_FAMILIES_FLAG).toEqual({
            key: 'accommodation-families',
            description: expect.stringMatching(/\S/),
            enabled: false,
            isActive: true,
            forceOnUserIds: [],
            forceOffUserIds: [],
            enabledForRoles: []
        });
    });
});
