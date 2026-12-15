/**
 * HOS-2707 data migration 0218 against a real, migrated PostgreSQL database (versioned
 * carril + extras, so the catalog immutability trigger and its additive-grant lane are
 * live). It builds its own scratch database (`hospeda_it_hos2707_grant`, dropped
 * afterwards).
 *
 * The first run gives EVERY version of the six venue and experience Basico, Pro and
 * Premium plans exactly one boolean `respond_reviews` row (no plan or trial quota); the
 * second run inserts nothing and changes no row; trial, floor, accommodation, tourist and
 * partner plans end exactly as they started.
 */
import type { DrizzleClient } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import { up } from '../../src/data-migrations/0218-hos-2707-respond-reviews-venue-experience-grant.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2707_grant' });
const KEY = 'respond_reviews';
let pool: Pool;
let db: DrizzleClient;

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

const run = () =>
    db.transaction(async (tx) => up({ db: tx } as unknown as Parameters<typeof up>[0]));

interface VersionRow {
    readonly version_id: string;
    readonly vertical: string;
    readonly slug: string;
    readonly rows: number;
    readonly plan_quota: number | null;
    readonly trial_quota: number | null;
}

/** One row per plan version: how many `respond_reviews` rows it holds, and their quotas. */
async function versions(): Promise<readonly VersionRow[]> {
    const { rows } = await pool.query<VersionRow>(
        `SELECT pv.id AS version_id, p.vertical::text AS vertical, p.slug,
                count(e.id)::int AS rows, max(e.plan_quota) AS plan_quota,
                max(e.trial_quota) AS trial_quota
           FROM plan_version pv
           JOIN plan p ON p.id = pv.plan_id AND p.vertical = pv.vertical
      LEFT JOIN plan_version_entitlement e ON e.plan_version_id = pv.id AND e.key = $1
       GROUP BY pv.id, p.vertical, p.slug`,
        [KEY]
    );
    return rows;
}

const granted = new Set(
    PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS.map((grant) => `${grant.vertical}/${grant.slug}`)
);
const isGranted = (row: VersionRow) => granted.has(`${row.vertical}/${row.slug}`);
const snapshot = (rows: readonly VersionRow[]) =>
    rows.map((row) => `${row.version_id}:${row.rows}`).sort();

/**
 * Publishes an OLDER (not current, not sellable) copy of the current version of each plan,
 * the way a subscriber pinned to a previous version sees the catalog. The baseline holds one
 * version per plan, so without this the "every version" claim could not be told from "the
 * current version".
 */
async function publishOlderVersions(slugs: readonly string[]): Promise<void> {
    await pool.query(
        `INSERT INTO plan_version
             (plan_id, vertical, rank, sellable, current, grace_days, trial_days,
              allows_pause, inherits_tourist_vip, payment_methods)
         SELECT pv.plan_id, pv.vertical, pv.rank, false, false, pv.grace_days, pv.trial_days,
                pv.allows_pause, pv.inherits_tourist_vip, pv.payment_methods
           FROM plan_version pv JOIN plan p ON p.id = pv.plan_id AND p.vertical = pv.vertical
          WHERE pv.current AND p.slug = ANY($1::text[])`,
        [slugs]
    );
}

describe('0218 respond_reviews grant on a real database (HOS-2707)', () => {
    it('grants every version of the six plans once, never anything else, and a second run changes nothing', async () => {
        // Arrange: a second, older version of every granted plan and of the trial plans
        await publishOlderVersions([
            ...PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS.map((g) => g.slug),
            'trial',
            'floor'
        ]);
        const before = await versions();
        const perPlan = new Map<string, number>();
        for (const row of before.filter(isGranted)) {
            const key = `${row.vertical}/${row.slug}`;
            perPlan.set(key, (perPlan.get(key) ?? 0) + 1);
        }
        expect([...perPlan.values()].every((count) => count === 2)).toBe(true);
        const target = before.filter(isGranted);
        const rest = before.filter((row) => !isGranted(row));
        expect(new Set(target.map((row) => `${row.vertical}/${row.slug}`))).toEqual(granted);
        expect(target.every((row) => row.rows === 0)).toBe(true);
        // The rest must include trial, floor and other verticals, or this test proves nothing.
        expect(rest.some((row) => row.slug === 'trial' && row.vertical === 'venue')).toBe(true);
        expect(rest.some((row) => row.slug === 'trial' && row.vertical === 'experience')).toBe(
            true
        );
        expect(rest.some((row) => row.slug === 'floor')).toBe(true);
        expect(rest.some((row) => row.vertical === 'tourist')).toBe(true);
        expect(rest.some((row) => row.vertical === 'accommodation')).toBe(true);

        // Act
        const first = await run();
        const afterFirst = await versions();
        const second = await run();
        const afterSecond = await versions();

        // Assert: exact rows after the first run, boolean (no quota)
        for (const row of afterFirst.filter(isGranted)) {
            expect(row.rows, `${row.vertical}/${row.slug}`).toBe(1);
            expect(row.plan_quota).toBeNull();
            expect(row.trial_quota).toBeNull();
        }
        expect(first.counts).toEqual({ entitlementsInserted: target.length });
        // Everything outside the six plans is exactly what it was.
        expect(snapshot(afterFirst.filter((row) => !isGranted(row)))).toEqual(snapshot(rest));
        // Second run: nothing inserted, nothing moved.
        expect(second.counts).toEqual({ entitlementsInserted: 0 });
        expect(snapshot(afterSecond)).toEqual(snapshot(afterFirst));
    });
});
