/**
 * @fileoverview
 * Integration tests for `0255-hos-3226-web-theme-system-to-light.ts` (HOS-3226).
 *
 * Runs against the REAL integration database with rollback isolation: every test
 * opens a transaction, runs setup, `up()` and assertions inside it, then throws
 * a sentinel so no row survives. A real database on purpose: what the migration
 * has to get right is the JSONB selection and the single-key `jsonb_set`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DrizzleClient } from '@repo/db';
import { eq, getDb, initializeDb, resetDb, sql, users } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { config as loadEnv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as webTheme from '../../src/data-migrations/0255-hos-3226-web-theme-system-to-light.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnv({ path: path.resolve(__dirname, '../../../../apps/api/.env.local') });

/** Stub actor: this migration only touches `ctx.db`. */
const STUB_ACTOR: Actor = {
    id: 'actor-stub-hos3226-web-theme',
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: []
};

/** Sentinel thrown at the end of every isolated test to force a rollback. */
class RollbackSignal extends Error {
    constructor() {
        super('RollbackSignal');
        this.name = 'RollbackSignal';
    }
}

let pool: Pool;

/** Runs `fn` inside a transaction that ALWAYS rolls back. */
async function withRollback(fn: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    try {
        await getDb().transaction(async (tx) => {
            await fn(tx);
            throw new RollbackSignal();
        });
    } catch (error) {
        if (error instanceof RollbackSignal) {
            return;
        }
        throw error;
    }
}

/** Builds the migration ctx against a transaction-scoped client. */
function buildCtx(tx: DrizzleClient): SeedMigrationCtx {
    return {
        db: tx,
        actor: STUB_ACTOR,
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
}

/** Inserts one user with exactly the given settings and returns its email. */
async function insertUser(
    tx: DrizzleClient,
    { key, settings }: { readonly key: string; readonly settings: Record<string, unknown> }
): Promise<string> {
    const email = `zzz-test-hos3226-${key}@example.test`;
    await tx.insert(users).values({ email, slug: `zzz-test-hos3226-${key}` });
    await tx
        .update(users)
        .set({ settings: sql`${JSON.stringify(settings)}::jsonb` })
        .where(eq(users.email, email));
    return email;
}

/** Reads the whole `settings` object for one email. */
async function readSettings(tx: DrizzleClient, email: string): Promise<unknown> {
    const rows = await tx
        .select({ settings: users.settings })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
    return rows[0]?.settings;
}

describe('HOS-3226: 0255-hos-3226-web-theme-system-to-light (integration)', () => {
    beforeAll(async () => {
        if (!process.env.HOSPEDA_DATABASE_URL) {
            throw new Error('HOSPEDA_DATABASE_URL is not set in this worktree');
        }
        pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
        resetDb();
        initializeDb(pool);
    });

    afterAll(async () => {
        await pool.end();
        resetDb();
    });

    it('rewrites only themeWeb "system", keeping every other key', async () => {
        await withRollback(async (tx) => {
            // Arrange
            const email = await insertUser(tx, {
                key: 'system',
                settings: {
                    themeWeb: 'system',
                    themeAdmin: 'system',
                    languageWeb: 'pt',
                    newsletter: true
                }
            });

            // Act
            const result = await webTheme.up(buildCtx(tx));

            // Assert
            expect(result.counts?.usersRewritten).toBeGreaterThanOrEqual(1);
            expect(await readSettings(tx, email)).toEqual({
                themeWeb: 'light',
                themeAdmin: 'system',
                languageWeb: 'pt',
                newsletter: true
            });
        });
    });

    it('leaves other values, an absent theme and the legacy darkMode alone', async () => {
        await withRollback(async (tx) => {
            // Arrange
            const dark = { themeWeb: 'dark' };
            const absent = { themeAdmin: 'system' };
            const legacy = { darkMode: true };
            const darkEmail = await insertUser(tx, { key: 'dark', settings: dark });
            const absentEmail = await insertUser(tx, { key: 'absent', settings: absent });
            const legacyEmail = await insertUser(tx, { key: 'legacy', settings: legacy });

            // Act
            await webTheme.up(buildCtx(tx));

            // Assert
            expect(await readSettings(tx, darkEmail)).toEqual(dark);
            expect(await readSettings(tx, absentEmail)).toEqual(absent);
            expect(await readSettings(tx, legacyEmail)).toEqual(legacy);
        });
    });

    it('rewrites nothing on a second run', async () => {
        await withRollback(async (tx) => {
            // Arrange
            await insertUser(tx, { key: 'twice', settings: { themeWeb: 'system' } });
            await webTheme.up(buildCtx(tx));

            // Act
            const second = await webTheme.up(buildCtx(tx));

            // Assert
            expect(second.counts?.usersRewritten).toBe(0);
        });
    });
});
