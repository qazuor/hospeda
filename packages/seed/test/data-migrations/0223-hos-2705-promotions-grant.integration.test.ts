/**
 * @fileoverview
 * Integration tests for `0223-hos-2705-promotions-grant` (HOS-2705).
 *
 * Runs against the REAL integration database (catalog loaded by the versioned migrations,
 * plan-catalog immutability triggers from extras 041) with the rollback-isolation idiom:
 * EVERY version of venue Basico and of the three experience plans gets `create_promotions`
 * plus `max_active_promotions` (2 / 2 / 5 / unlimited), trial and floor plans get nothing,
 * accommodation is left alone, and a second run inserts nothing.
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
import {
    PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS,
    PRODUCTION_PLAN_PROMOTIONS_GRANTS
} from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0223-hos-2705-promotions-grant.js';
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

/** `vertical/slug` of every plan holding `create_promotions` on at least one version. */
async function holders(tx: DrizzleClient): Promise<string[]> {
    const result = await rows(
        tx,
        sql`select distinct pv.vertical::text || '/' || p.slug as holder
            from plan_version_entitlement e
            join plan_version pv on pv.id = e.plan_version_id
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where e.key = 'create_promotions'
            order by 1`
    );
    return result.map((row) => String(row.holder));
}

/** Versions of a plan that lack the entitlement or hold a limit other than the decided one. */
async function wrongVersions(
    tx: DrizzleClient,
    grant: (typeof PRODUCTION_PLAN_PROMOTIONS_GRANTS)[number]
): Promise<number> {
    const [row] = await rows(
        tx,
        sql`select count(*)::int as n from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where pv.vertical = ${grant.vertical} and p.slug = ${grant.slug}
              and not (
                  exists (select 1 from plan_version_entitlement e
                          where e.plan_version_id = pv.id and e.key = 'create_promotions')
                  and exists (select 1 from plan_version_limit l
                          where l.plan_version_id = pv.id and l.key = ${grant.limit.key}
                            and l.value = ${grant.limit.value})
              )`
    );
    return Number(row?.n ?? -1);
}

/** Versions of an experience plan that do NOT hold `vip_only_promotions`. */
async function versionsWithoutVipOnly(tx: DrizzleClient, slug: string): Promise<number> {
    const [row] = await rows(
        tx,
        sql`select count(*)::int as n from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where pv.vertical = 'experience' and p.slug = ${slug}
              and not exists (
                  select 1 from plan_version_entitlement e
                  where e.plan_version_id = pv.id and e.key = 'vip_only_promotions'
              )`
    );
    return Number(row?.n ?? -1);
}

/** The limit values of a plan across its versions, as a sorted distinct list. */
async function limitValues(tx: DrizzleClient, vertical: string, slug: string): Promise<number[]> {
    const result = await rows(
        tx,
        sql`select distinct l.value from plan_version_limit l
            join plan_version pv on pv.id = l.plan_version_id
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where pv.vertical = ${vertical} and p.slug = ${slug}
              and l.key = 'max_active_promotions'
            order by 1`
    );
    return result.map((row) => Number(row.value));
}

describe('HOS-2705: 0223-hos-2705-promotions-grant (integration)', () => {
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

    it('grants the decided quota to EVERY version of each plan and leaves the rest alone', async () => {
        await withRollback(async (tx) => {
            // Arrange: an extra, older-style version a subscriber could be pinned to.
            const extraExperienceBasico = await addVersion(tx, 'experience', 'experience-basico');
            const accommodationBefore = await limitValues(tx, 'accommodation', 'owner-pro');

            // Act
            await migration.up(buildCtx(tx));

            // Assert: every version of the four plans holds the entitlement and the limit.
            for (const grant of PRODUCTION_PLAN_PROMOTIONS_GRANTS) {
                expect(await wrongVersions(tx, grant)).toBe(0);
            }
            const [extra] = await rows(
                tx,
                sql`select value from plan_version_limit
                    where plan_version_id = ${extraExperienceBasico} and key = 'max_active_promotions'`
            );
            expect(extra).toEqual({ value: 2 });
            // Only sellable owner plans hold the key: no trial, floor or pre-trial plan
            // received it. (Venue Pro / Premium come from 0187, which this database may
            // not have run, so they are not asserted here.)
            const holding = await holders(tx);
            for (const grant of PRODUCTION_PLAN_PROMOTIONS_GRANTS) {
                expect(holding).toContain(`${grant.vertical}/${grant.slug}`);
            }
            expect(holding.filter((plan) => /\/(trial|floor|pre-trial)$/.test(plan))).toEqual([]);
            expect(await limitValues(tx, 'accommodation', 'owner-pro')).toEqual(
                accommodationBefore
            );
            // Free / VIP model: every version of the three experience plans may publish «Solo VIP».
            for (const plan of PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS) {
                expect(await versionsWithoutVipOnly(tx, plan.slug)).toBe(0);
            }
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
            expect(second.counts).toEqual({
                entitlementsInserted: 0,
                limitsInserted: 0,
                vipOnlyInserted: 0
            });
        });
    });
});
