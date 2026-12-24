/**
 * HOS-354: the `account.actAs` family reaches SUPER_ADMIN and only SUPER_ADMIN,
 * both on a fresh DB (the baseline) and on a live one (the data-migration).
 */
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0254-hos-354-account-act-as-permissions.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const FAMILY = [
    PermissionEnum.ACCOUNT_ACT_AS,
    PermissionEnum.ACCOUNT_ACT_AS_CREATE,
    PermissionEnum.ACCOUNT_ACT_AS_MANAGE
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

describe('0252 HOS-354 account.actAs grants', () => {
    it('grants on a live DB exactly what the baseline grants on a fresh one', () => {
        const baseline = Object.entries(ROLE_PERMISSIONS).flatMap(([role, permissions]) =>
            FAMILY.filter((permission) => permissions.includes(permission)).map((permission) => ({
                role,
                permission
            }))
        );

        expect(baseline).toHaveLength(3);
        expect(migration.GRANTS).toEqual(baseline);
    });

    it('reports a re-run as already present', async () => {
        const first = await migration.up(buildCtx(migration.GRANTS));
        const repeated = await migration.up(buildCtx([]));

        expect(first.counts).toEqual({ granted: 3, alreadyPresent: 0 });
        expect(repeated.counts).toEqual({ granted: 0, alreadyPresent: 3 });
    });
});
