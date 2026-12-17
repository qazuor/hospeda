import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { GRANTS } from '../../src/data-migrations/0234-hos-3133-listing-review-create-permissions.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

describe('HOS-3133 review-create role grants', () => {
    const accommodationRoles = Object.values(RoleEnum).filter((role) =>
        ROLE_PERMISSIONS[role].includes(PermissionEnum.ACCOMMODATION_REVIEW_CREATE)
    );

    it.each([
        PermissionEnum.VENUE_REVIEW_CREATE,
        PermissionEnum.EXPERIENCE_REVIEW_CREATE
    ])('grants %s to exactly the accommodation review-create roles in both seeds', (permission) => {
        expect(accommodationRoles).toHaveLength(5);
        expect(
            Object.values(RoleEnum).filter((role) => ROLE_PERMISSIONS[role].includes(permission))
        ).toEqual(accommodationRoles);
        expect(
            GRANTS.filter((grant) => grant.permission === permission)
                .map(({ role }) => role)
                .sort()
        ).toEqual([...accommodationRoles].sort());
    });
});
