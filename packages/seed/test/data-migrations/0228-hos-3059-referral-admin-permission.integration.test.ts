/**
 * @fileoverview HOS-3059: migration 0228 against a real database. The unit test
 * stubs `ctx.db`, which cannot show that the second run is a no-op under the real
 * composite primary key, nor that the row lands in `role_permission`.
 *
 * Uses the rollback-isolation idiom of the sibling 0059 integration tests.
 */
import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    initializeDb,
    resetDb,
    rolePermission
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { loadMigrationByNumber } from './__helpers__/load-migration.js';

const migration = await loadMigrationByNumber({ number: '0228' });

const STUB_ACTOR: Actor = {
    id: 'actor-stub-hos3059-0228',
    role: RoleEnum.SUPER_ADMIN,
    permissions: []
};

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

const ctxFor = (tx: DrizzleClient) =>
    ({ db: tx, actor: STUB_ACTOR }) as unknown as SeedMigrationCtx;

describe('HOS-3059 0228 referral admin permission (real database)', () => {
    beforeAll(() => {
        if (!process.env.HOSPEDA_DATABASE_URL) {
            throw new Error(
                'HOSPEDA_DATABASE_URL is not set: is the integration global-setup wired?'
            );
        }
        pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
        resetDb();
        initializeDb(pool);
    });
    afterAll(async () => {
        await pool.end();
        resetDb();
    });

    it('grants SUPER_ADMIN the permission once and a second run changes nothing', async () => {
        await withRollback(async (tx) => {
            const byPermission = eq(
                rolePermission.permission,
                PermissionEnum.BILLING_MANAGE_REFERRALS
            );
            await tx.delete(rolePermission).where(byPermission);

            const first = await migration.up(ctxFor(tx));
            const second = await migration.up(ctxFor(tx));

            expect(first.counts).toEqual({ granted: 1, alreadyPresent: 0 });
            expect(second.counts).toEqual({ granted: 0, alreadyPresent: 1 });
            const rows = await tx
                .select()
                .from(rolePermission)
                .where(and(byPermission, eq(rolePermission.role, RoleEnum.SUPER_ADMIN)));
            expect(rows).toHaveLength(1);
            expect(await tx.select().from(rolePermission).where(byPermission)).toHaveLength(1);
        });
    });
});
