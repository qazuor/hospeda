/**
 * @fileoverview HOS-4498: migration 0261 against a real database. It proves that a
 * fresh database (baseline seed) and one that already existed (migration) end with
 * the same ADMIN set, that a second run changes nothing, and that neither the other
 * roles nor the permissions given to one person are touched.
 */
import * as models from '@repo/db';
import {
    type DrizzleClient,
    eq,
    getDb,
    initializeDb,
    resetDb,
    rolePermission,
    userPermission,
    users
} from '@repo/db';
import {
    PermissionEffectEnum,
    PermissionEnum,
    RoleEnum,
    SUPER_ADMIN_ONLY_PERMISSIONS
} from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    GRANTS,
    meta,
    up
} from '../../src/data-migrations/0261-hos-4498-admin-permission-split.js';
import { discoverMigrationFiles } from '../../src/data-migrations/discover.js';
import type { SeedMigrationCtx, SeedMigrationModule } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS, seedRolePermissions } from '../../src/required/rolePermissions.seed.js';
import { closeSeedDb, initSeedDb } from '../../src/utils/db.js';

class RollbackSignal extends Error {}

let pool: Pool;

/** Runs `fn` inside a transaction that always rolls back. */
async function withRollback(fn: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    try {
        await getDb().transaction(async (tx) => {
            await fn(tx);
            throw new RollbackSignal();
        });
    } catch (error) {
        if (!(error instanceof RollbackSignal)) throw error;
    }
}

const ctxFor = (tx: DrizzleClient) => ({ db: tx, models }) as unknown as SeedMigrationCtx;

/** Every `role permission` pair in the database, sorted. */
const readRoleRows = async (db: DrizzleClient) =>
    (await db.select().from(rolePermission))
        .map(({ role, permission }) => `${role} ${permission}`)
        .sort();

const isAdminRow = (row: string) => row.startsWith(`${RoleEnum.ADMIN} `);

const OTHER_ROLE_ROWS = Object.values(RoleEnum)
    .filter((role) => role !== RoleEnum.ADMIN)
    .flatMap((role) => ROLE_PERMISSIONS[role].map((permission) => ({ role, permission })));

/** Two permissions ADMIN held before the split and keeps after it. */
const KEPT_BY_ADMIN = [PermissionEnum.ACCOMMODATION_CREATE, PermissionEnum.BILLING_VIEW_OWN];

/** The ten permissions the baseline gave ADMIN before the split and it loses. */
const LOST_BY_ADMIN = [
    PermissionEnum.USER_UPDATE_ROLES,
    PermissionEnum.METRICS_RESET,
    PermissionEnum.SETTINGS_MANAGE,
    PermissionEnum.REVALIDATION_CONFIG_EDIT,
    PermissionEnum.SETTINGS_GENERAL_VIEW,
    PermissionEnum.SETTINGS_GENERAL_WRITE,
    PermissionEnum.BILLING_SETTINGS_VIEW,
    PermissionEnum.BILLING_SETTINGS_WRITE,
    PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
    PermissionEnum.INTEGRATION_CLIENT_MANAGE
];

/** A reserved permission the baseline never gave ADMIN, added to the role from the panel. */
const DRIFTED_ONTO_ADMIN = PermissionEnum.EXCHANGE_RATE_VIEW;

/** The migrations after the split that grant permissions: a live database runs them too. */
async function readLaterGrantMigrations(): Promise<readonly SeedMigrationModule[]> {
    const later = (await discoverMigrationFiles()).filter(
        ({ numericPrefix }) => numericPrefix > 261
    );
    const modules = await Promise.all(
        later.map(
            ({ filePath }) =>
                import(/* @vite-ignore */ filePath) as Promise<
                    SeedMigrationModule & { readonly GRANTS?: readonly unknown[] }
                >
        )
    );
    return modules.filter((migration) => migration.GRANTS !== undefined);
}

/** Leaves the database as one seeded before the split, with a drifted ADMIN role. */
async function plantExistingDatabase(tx: DrizzleClient): Promise<void> {
    await tx.delete(rolePermission);
    await tx.insert(rolePermission).values([
        ...OTHER_ROLE_ROWS,
        ...[...KEPT_BY_ADMIN, ...LOST_BY_ADMIN, DRIFTED_ONTO_ADMIN].map((permission) => ({
            role: RoleEnum.ADMIN,
            permission
        }))
    ]);
}

describe('HOS-4498 0261 ADMIN permission split (real database)', () => {
    beforeAll(() => {
        if (!process.env.HOSPEDA_DATABASE_URL) {
            throw new Error(
                'HOSPEDA_DATABASE_URL is not set: is the integration global-setup wired?'
            );
        }
        pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
        resetDb();
        initializeDb(pool);
        // The seed module resolves its own copy of `@repo/db`: connect it the way the CLI does.
        initSeedDb();
    });

    afterAll(async () => {
        await closeSeedDb();
        await pool.end();
        resetDb();
    });

    it('is declared destructive, so production asks for the explicit opt-in', () => {
        expect(meta).toEqual({
            name: '0261-hos-4498-admin-permission-split',
            group: 'required',
            destructive: true
        });
    });

    it('leaves an existing database with the role permissions of a freshly seeded one', async () => {
        const before = await getDb().select().from(rolePermission);
        let fresh: string[] = [];
        try {
            await getDb().delete(rolePermission);
            await seedRolePermissions();
            fresh = await readRoleRows(getDb());
        } finally {
            await getDb().delete(rolePermission);
            if (before.length > 0) await getDb().insert(rolePermission).values(before);
        }

        await withRollback(async (tx) => {
            await plantExistingDatabase(tx);

            await up(ctxFor(tx));
            expect((await readRoleRows(tx)).filter(isAdminRow)).toHaveLength(GRANTS.length);

            for (const migration of await readLaterGrantMigrations()) {
                await migration.up(ctxFor(tx));
            }
            expect(await readRoleRows(tx)).toEqual(fresh);
        });
    }, 60_000);

    it('adds what is missing, removes only the reserved ones, and replays as a no-op', async () => {
        await withRollback(async (tx) => {
            await plantExistingDatabase(tx);

            const first = await up(ctxFor(tx));
            const afterFirst = await readRoleRows(tx);
            const second = await up(ctxFor(tx));

            expect(first.counts).toEqual({
                granted: GRANTS.length - KEPT_BY_ADMIN.length,
                alreadyPresent: KEPT_BY_ADMIN.length,
                revoked: LOST_BY_ADMIN.length + 1
            });
            expect(second.counts).toEqual({
                granted: 0,
                alreadyPresent: GRANTS.length,
                revoked: 0
            });
            expect(await readRoleRows(tx)).toEqual(afterFirst);
            for (const permission of SUPER_ADMIN_ONLY_PERMISSIONS) {
                expect(afterFirst).not.toContain(`${RoleEnum.ADMIN} ${permission}`);
            }
        });
    });

    it('changes no other role', async () => {
        await withRollback(async (tx) => {
            await plantExistingDatabase(tx);
            const before = (await readRoleRows(tx)).filter((row) => !isAdminRow(row));

            await up(ctxFor(tx));

            expect(before).toHaveLength(OTHER_ROLE_ROWS.length);
            expect((await readRoleRows(tx)).filter((row) => !isAdminRow(row))).toEqual(before);
        });
    });

    it('keeps the permissions given to one person, grants and denials', async () => {
        await withRollback(async (tx) => {
            await plantExistingDatabase(tx);
            const [user] = await tx
                .insert(users)
                .values({
                    email: `hos4498-${crypto.randomUUID()}@example.com`,
                    displayName: 'HOS-4498 fixture'
                })
                .returning();
            if (!user) throw new Error('user insert failed');
            const own = [
                {
                    userId: user.id,
                    permission: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
                    effect: PermissionEffectEnum.GRANT
                },
                {
                    userId: user.id,
                    permission: PermissionEnum.ATTRACTION_CREATE,
                    effect: PermissionEffectEnum.DENY
                }
            ];
            await tx.insert(userPermission).values(own);

            await up(ctxFor(tx));

            const kept = await tx
                .select()
                .from(userPermission)
                .where(eq(userPermission.userId, user.id));
            expect(kept).toHaveLength(own.length);
            expect(kept).toEqual(expect.arrayContaining(own));
        });
    });
});
