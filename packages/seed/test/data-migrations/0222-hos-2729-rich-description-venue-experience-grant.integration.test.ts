/**
 * @fileoverview
 * Integration tests for `0222-hos-2729-rich-description-venue-experience-grant` (HOS-2729).
 *
 * Runs against the REAL integration database (catalog loaded by the versioned migrations,
 * plan-catalog immutability triggers from extras 041) with the rollback-isolation idiom:
 * every version of venue and experience Pro/Premium gets `can_use_rich_description`,
 * Basico and the trial plans get nothing, accommodation is left alone (it already holds the key
 * on Pro and Premium from 0144), and a second run inserts nothing.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DrizzleClient } from '@repo/db';
import { getDb, initializeDb, resetDb, sql } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { config as loadEnv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0222-hos-2729-rich-description-venue-experience-grant.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnv({ path: path.resolve(__dirname, '../../../../apps/api/.env.local') });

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
        if (error instanceof RollbackSignal) return;
        throw error;
    }
}

function buildCtx(tx: DrizzleClient): SeedMigrationCtx {
    const actor: Actor = {
        id: '00000000-0000-4000-8000-000000000000',
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: []
    };
    return { db: tx, actor, models: {}, services: {}, helpers: {} } as unknown as SeedMigrationCtx;
}

type Row = Record<string, unknown>;

async function rows(tx: DrizzleClient, query: ReturnType<typeof sql>): Promise<Row[]> {
    return ((await tx.execute(query)) as unknown as { rows: Row[] }).rows;
}

/** Publishes an extra, non-current version of a plan inside the test transaction. */
async function addVersion(tx: DrizzleClient, vertical: string, slug: string): Promise<string> {
    const [row] = await rows(
        tx,
        sql`insert into plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause)
            select p.id, p.vertical, 99, false, false, 0, false from plan p
            where p.vertical = ${vertical} and p.slug = ${slug}
            returning id`
    );
    if (!row) throw new Error(`plan ${vertical}/${slug} is not in the catalog`);
    return String(row.id);
}

/** `vertical/slug` of every plan version holding one of the rich description key. */
async function holders(tx: DrizzleClient): Promise<string[]> {
    const result = await rows(
        tx,
        sql`select distinct pv.vertical::text || '/' || p.slug || '=' || e.key as holder
            from plan_version_entitlement e
            join plan_version pv on pv.id = e.plan_version_id
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where e.key = 'can_use_rich_description' and pv.vertical::text in ('venue', 'experience')
            order by 1`
    );
    return result.map((row) => String(row.holder));
}

/** Versions of a plan that do NOT hold the key. */
async function versionsWithout(
    tx: DrizzleClient,
    grant: (typeof PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS)[number]
): Promise<number> {
    const [row] = await rows(
        tx,
        sql`select count(*)::int as n from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where pv.vertical = ${grant.vertical} and p.slug = ${grant.slug}
              and not exists (
                  select 1 from plan_version_entitlement e
                  where e.plan_version_id = pv.id and e.key = ${grant.key}
              )`
    );
    return Number(row?.n ?? -1);
}

describe('HOS-2729: 0222-hos-2729-rich-description-venue-experience-grant (integration)', () => {
    beforeAll(() => {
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

    it('grants each key to EVERY version of its own Pro and Premium plans and nothing else', async () => {
        await withRollback(async (tx) => {
            // Arrange: an extra, older-style version a subscriber could be pinned to.
            const extraVenuePro = await addVersion(tx, 'venue', 'venue-pro');

            // Act
            const result = await migration.up(buildCtx(tx));

            // Assert
            expect(Number(result.counts?.entitlementsInserted)).toBeGreaterThanOrEqual(4);
            for (const grant of PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS) {
                expect(await versionsWithout(tx, grant)).toBe(0);
            }
            const [extra] = await rows(
                tx,
                sql`select key from plan_version_entitlement
                    where plan_version_id = ${extraVenuePro} and key = 'can_use_rich_description'`
            );
            expect(extra).toEqual({ key: 'can_use_rich_description' });
            expect(await holders(tx)).toEqual([
                'experience/experience-premium=can_use_rich_description',
                'experience/experience-pro=can_use_rich_description',
                'venue/venue-premium=can_use_rich_description',
                'venue/venue-pro=can_use_rich_description'
            ]);
            const [setting] = await rows(
                tx,
                sql`select current_setting('hospeda.catalog_additive_grant', true) as value`
            );
            expect(setting).toEqual({ value: '' });
        });
    });

    it('is idempotent: a second run inserts nothing', async () => {
        await withRollback(async (tx) => {
            // Arrange
            await migration.up(buildCtx(tx));

            // Act
            const second = await migration.up(buildCtx(tx));

            // Assert
            expect(second.counts).toEqual({ entitlementsInserted: 0 });
        });
    });
});
