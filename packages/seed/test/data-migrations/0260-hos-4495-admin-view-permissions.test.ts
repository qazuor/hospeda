/**
 * HOS-4495: the six admin list `_VIEW` permissions reach ADMIN and only ADMIN,
 * both on a fresh DB (the baseline) and on a live one (the data-migration).
 * The two halves are asserted against each other so the dual-write cannot drift.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0260-hos-4495-admin-view-permissions.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const ADMIN_VIEW_FAMILY = [
    PermissionEnum.AMENITY_VIEW,
    PermissionEnum.FEATURE_VIEW,
    PermissionEnum.ATTRACTION_VIEW,
    PermissionEnum.POINT_OF_INTEREST_VIEW,
    PermissionEnum.EVENT_LOCATION_VIEW,
    PermissionEnum.POST_SPONSOR_VIEW
];

/** Fake context whose insert resolves `returning()` to `inserted`. */
function buildCtx(inserted: readonly unknown[]): SeedMigrationCtx {
    const db = {
        insert: () => ({
            values: () => ({ onConflictDoNothing: () => ({ returning: async () => inserted }) })
        })
    };
    return { db } as unknown as SeedMigrationCtx;
}

describe('0260 HOS-4495 admin view grants', () => {
    it('declares exactly six ADMIN-only grants matching the baseline', () => {
        const baseline = Object.entries(ROLE_PERMISSIONS).flatMap(([role, permissions]) =>
            ADMIN_VIEW_FAMILY.filter((permission) => permissions.includes(permission)).map(
                (permission) => ({ role, permission })
            )
        );

        expect(baseline).toHaveLength(6);
        for (const grant of baseline) {
            expect(grant.role).toBe(RoleEnum.ADMIN);
        }
        expect(migration.GRANTS).toEqual(baseline);
    });

    it('gives the six permissions to no other role in the baseline', () => {
        const holders = Object.entries(ROLE_PERMISSIONS)
            .filter(([, permissions]) =>
                ADMIN_VIEW_FAMILY.every((permission) => permissions.includes(permission))
            )
            .map(([role]) => role);

        expect(holders).toEqual([RoleEnum.ADMIN]);
    });

    it('reports a re-run as already present', async () => {
        const first = await migration.up(buildCtx(migration.GRANTS));
        const repeated = await migration.up(buildCtx([]));

        expect(first.counts).toEqual({ granted: 6, alreadyPresent: 0 });
        expect(repeated.counts).toEqual({ granted: 0, alreadyPresent: 6 });
    });
});
