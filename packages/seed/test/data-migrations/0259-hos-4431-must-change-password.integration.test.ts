/**
 * @fileoverview
 * HOS-4431 against real PostgreSQL: the `must_change_password` column is the flag
 * that rules.
 *
 * - `0259` turns it on for the accounts that only carry the old
 *   `adminInfo.passwordChangeRequired` flag, and for nobody else.
 * - The super admin loader writes it when it creates the account. The assertion
 *   reads the ROW: the model accepts any key and returns whatever it got back,
 *   so its return value alone would not prove the column was written.
 *
 * Each worker owns its database (see `vitest.integration.config.ts`).
 */
import { randomUUID } from 'node:crypto';
import type { DrizzleClient } from '@repo/db';
import {
    eq,
    getDb,
    inArray,
    initializeDb,
    resetDb,
    sql,
    UserModel,
    userRole,
    users
} from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { up } from '../../src/data-migrations/0259-hos-4431-must-change-password-from-admin-info.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { closeSeedDb, initSeedDb } from '../../src/utils/db.js';
import { loadSuperAdminAndGetActor } from '../../src/utils/superAdminLoader.js';

/** Sentinel thrown at the end of an isolated test to force a rollback. */
class RollbackSignal extends Error {}

let pool: Pool;

/** Runs `fn` inside a transaction that ALWAYS rolls back. */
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

const ctxOf = (tx: DrizzleClient) => ({ db: tx }) as unknown as SeedMigrationCtx;

beforeAll(() => {
    pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
    resetDb();
    initializeDb(pool);
});

afterAll(async () => {
    vi.unstubAllEnvs();
    await pool.end();
    resetDb();
});

describe('0259-hos-4431-must-change-password-from-admin-info', () => {
    it('flags only the accounts with the old flag, and a second run changes nothing', async () => {
        await withRollback(async (tx) => {
            // Arrange: the only rows with the old flag are the ones of this test.
            await tx
                .update(users)
                .set({ adminInfo: null })
                .where(sql`${users.adminInfo} ->> 'passwordChangeRequired' = 'true'`);
            const run = randomUUID();
            const mail = (label: string) => `zzz-hos4431-${label}-${run}@example.test`;
            const info = (passwordChangeRequired?: boolean) => ({
                favorite: false,
                ...(passwordChangeRequired === undefined ? {} : { passwordChangeRequired })
            });
            await tx.insert(users).values([
                { email: mail('old-flag'), adminInfo: info(true) },
                {
                    email: mail('old-flag-deleted'),
                    adminInfo: info(true),
                    deletedAt: new Date()
                },
                { email: mail('both'), adminInfo: info(true), mustChangePassword: true },
                { email: mail('column'), mustChangePassword: true },
                { email: mail('off'), adminInfo: info(false) },
                { email: mail('no-key'), adminInfo: info() },
                { email: mail('no-info') }
            ]);
            const labels = [
                'old-flag',
                'old-flag-deleted',
                'both',
                'column',
                'off',
                'no-key',
                'no-info'
            ];
            const read = async () => {
                const rows = await tx
                    .select({ email: users.email, flag: users.mustChangePassword })
                    .from(users)
                    .where(inArray(users.email, labels.map(mail)));
                return Object.fromEntries(
                    labels.map((label) => [
                        label,
                        rows.find((row) => row.email === mail(label))?.flag
                    ])
                );
            };
            const expected = {
                'old-flag': true,
                'old-flag-deleted': true,
                both: true,
                column: true,
                off: false,
                'no-key': false,
                'no-info': false
            };

            // Act
            const first = await up(ctxOf(tx));
            const afterFirst = await read();
            const second = await up(ctxOf(tx));

            // Assert
            expect(first.counts?.usersFlagged).toBe(2);
            expect(afterFirst).toEqual(expected);
            expect(second.counts?.usersFlagged).toBe(0);
            expect(await read()).toEqual(expected);
        });
    });
});

describe('loadSuperAdminAndGetActor', () => {
    // `src/` resolves its own copy of `@repo/db`, with its own client.
    beforeAll(initSeedDb);
    afterAll(closeSeedDb);

    it('creates the super admin with the column turned on in its row', async () => {
        // Arrange: no super admin, so the loader takes its creation branch.
        const db = getDb();
        const previous = await db
            .delete(userRole)
            .where(eq(userRole.role, RoleEnum.SUPER_ADMIN))
            .returning();
        vi.stubEnv('HOSPEDA_SEED_SUPER_ADMIN_EMAIL', `zzz-hos4431-${randomUUID()}@example.test`);
        vi.stubEnv('HOSPEDA_SEED_SUPER_ADMIN_PASSWORD', `Pw-${randomUUID()}`);
        let createdId: string | undefined;

        try {
            // Act
            createdId = (await loadSuperAdminAndGetActor()).id;

            // Assert
            const [row] = await db
                .select({ flag: users.mustChangePassword, adminInfo: users.adminInfo })
                .from(users)
                .where(eq(users.id, createdId));
            expect(row?.flag).toBe(true);
            expect(row?.adminInfo?.passwordChangeRequired).toBe(true);
            // `/auth/me` reads the flag through the model: it must not drop the column.
            expect(await new UserModel().findById(createdId)).toMatchObject({
                mustChangePassword: true
            });
        } finally {
            if (createdId) await db.delete(users).where(eq(users.id, createdId));
            if (previous.length > 0) await db.insert(userRole).values(previous);
        }
    });
});
