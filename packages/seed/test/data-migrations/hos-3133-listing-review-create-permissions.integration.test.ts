import { eq, getDb, initializeDb, resetDb, rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { up } from '../../src/data-migrations/0234-hos-3133-listing-review-create-permissions.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

let pool: Pool | undefined;

beforeAll(() => {
    const connectionString = process.env.HOSPEDA_DATABASE_URL;
    if (!connectionString) throw new Error('Missing seed integration worker database URL');
    pool = new Pool({ connectionString });
    resetDb();
    initializeDb(pool);
});

afterAll(async () => {
    await pool?.end();
    resetDb();
});

it('persists matching review-create grants and inserts nothing on replay', async () => {
    const source = PermissionEnum.ACCOMMODATION_REVIEW_CREATE;
    const roles = Object.values(RoleEnum).filter((role) => ROLE_PERMISSIONS[role].includes(source));

    await getDb().transaction(async (tx) => {
        await tx
            .insert(rolePermission)
            .values(roles.map((role) => ({ role, permission: source })))
            .onConflictDoNothing();
        const ctx = { db: tx } as SeedMigrationCtx;

        expect((await up(ctx)).counts).toEqual({ granted: 10, alreadyPresent: 0 });
        expect((await up(ctx)).counts).toEqual({ granted: 0, alreadyPresent: 10 });

        const readRoles = async (permission: PermissionEnum) =>
            (
                await tx
                    .select({ role: rolePermission.role })
                    .from(rolePermission)
                    .where(eq(rolePermission.permission, permission))
            )
                .map(({ role }) => role)
                .sort();
        const sourceRoles = await readRoles(source);
        expect(sourceRoles).toEqual([...roles].sort());
        expect(await readRoles(PermissionEnum.VENUE_REVIEW_CREATE)).toEqual(sourceRoles);
        expect(await readRoles(PermissionEnum.EXPERIENCE_REVIEW_CREATE)).toEqual(sourceRoles);
    });
});
