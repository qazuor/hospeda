/**
 * HOS-55 (U1.3) against a real migrated PostgreSQL database: every version of the accommodation
 * trial receives its three unit limits, a second run inserts nothing, a conflicting value is
 * kept, `pre_trial` gets no row, and the resolved trial of the listing verticals keeps every
 * value it had (AC-15.6).
 */
import { type DrizzleClient, PlanCatalogModel } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTrialValues } from '../../../verticals/src/effective-set/trial-ratchet.js';
import type { PlanCatalogReader } from '../../../verticals/src/plan-catalog/catalog-reader.js';
import { up } from '../../src/data-migrations/0257-hos55-unit-trial-limits.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos55_unit_trial' });
const UNIT_LIMITS = {
    max_complex_units: 2147483647,
    max_hotel_rooms: 2147483647,
    max_photos_per_unit: 5
} as const;
const LISTING_VERTICALS = ['accommodation', 'venue', 'experience'] as const;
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

/** Every stored limit row, as `vertical/slug/version/key` to value. */
async function storedLimits(): Promise<Record<string, number>> {
    const { rows } = await pool.query<{ id: string; value: number }>(
        `SELECT concat_ws('/', pv.vertical, p.slug, pv.id, l.key) AS id, l.value
           FROM plan_version_limit l
           JOIN plan_version pv ON pv.id = l.plan_version_id
           JOIN plan p ON p.id = pv.plan_id AND p.vertical = pv.vertical`
    );
    return Object.fromEntries(rows.map(({ id, value }) => [id, value]));
}

async function versionIds(role: 'trial' | 'pre_trial'): Promise<string[]> {
    const { rows } = await pool.query<{ id: string }>(
        `SELECT pv.id FROM plan_version pv JOIN plan p ON p.id = pv.plan_id
          WHERE p.vertical = 'accommodation' AND p.role::text = $1 ORDER BY pv.id`,
        [role]
    );
    return rows.map(({ id }) => id);
}

/** The full trial of a vertical, resolved by the production code from the stored catalog. */
async function trialOf(vertical: string) {
    const model = new PlanCatalogModel();
    const reader = {
        findPlanVersionEffects: ({ id }: { readonly id: string }) =>
            model.findPlanVersionEffects({ id, tx: db }),
        findSellableCurrentVersions: (args: { readonly vertical: string }) =>
            model.findSellableCurrentVersions({ ...args, tx: db }),
        findCurrentPlanVersion: (args: { readonly planId: string }) =>
            model.findCurrentPlanVersion({ ...args, tx: db })
    } as unknown as PlanCatalogReader;
    const { rows } = await pool.query<{ plan_id: string; version_id: string }>(
        `SELECT p.id AS plan_id, pv.id AS version_id
           FROM plan p JOIN plan_version pv ON pv.plan_id = p.id AND pv.current
          WHERE p.vertical = $1 AND p.role = 'trial'`,
        [vertical]
    );
    const trialPlan = rows[0];
    const sellable = await model.findSellableCurrentVersions({ vertical, tx: db });
    const lowest = sellable[0];
    const highest = sellable.at(-1);
    if (!trialPlan || !lowest || !highest) throw new Error(`Incomplete catalog: ${vertical}`);
    const grants = await resolveTrialValues({
        reader,
        trial: {
            userId: 'user-1',
            vertical,
            trialPlanId: trialPlan.plan_id,
            floor: {
                entitlementsVersionId: highest.id,
                limitsVersionId: lowest.id,
                trialPlanVersionId: trialPlan.version_id
            }
        }
    });
    return Object.fromEntries(grants.map(({ key, value }) => [key, value]));
}

describe('0257 — unit limits of the accommodation trial on a real database', () => {
    it('adds only the three keys to the resolved accommodation trial and is idempotent', async () => {
        // Arrange
        const before = await storedLimits();
        const trialsBefore = await Promise.all(LISTING_VERTICALS.map(trialOf));
        const trialVersions = await versionIds('trial');
        expect(trialVersions.length).toBeGreaterThan(0);
        expect((await versionIds('pre_trial')).length).toBeGreaterThan(0);

        // Act
        const first = await run();
        const afterFirst = await storedLimits();
        const second = await run();

        // Assert: three rows per trial version and nothing else, so none in pre_trial.
        expect(first.counts).toEqual({
            versionsGranted: trialVersions.length,
            limitsInserted: trialVersions.length * 3,
            conflicts: 0
        });
        expect(second.counts).toEqual({ versionsGranted: 0, limitsInserted: 0, conflicts: 0 });
        const added = Object.fromEntries(
            trialVersions.flatMap((id) =>
                Object.entries(UNIT_LIMITS).map(([key, value]) => [
                    `accommodation/trial/${id}/${key}`,
                    value
                ])
            )
        );
        expect(afterFirst).toEqual({ ...before, ...added });
        expect(await storedLimits()).toEqual(afterFirst);

        // Assert: the resolved trial only gains the three keys.
        const [accommodation, ...others] = trialsBefore;
        const [accommodationAfter, ...othersAfter] = await Promise.all(
            LISTING_VERTICALS.map(trialOf)
        );
        expect(Object.keys(accommodation ?? {})).toContain('max_accommodations');
        expect(accommodationAfter).toEqual({ ...accommodation, ...UNIT_LIMITS });
        expect(othersAfter).toEqual(others);
    });

    it('reports a conflicting value and keeps it', async () => {
        // Arrange
        const [conflictVersion] = await versionIds('trial');
        if (!conflictVersion) throw new Error('Missing trial version');
        // The stored rows are immutable: only this scratch database lifts the trigger.
        await pool.query('ALTER TABLE plan_version_limit DISABLE TRIGGER USER');
        await pool.query(
            "UPDATE plan_version_limit SET value = 9 WHERE plan_version_id = $1 AND key = 'max_photos_per_unit'",
            [conflictVersion]
        );
        await pool.query('ALTER TABLE plan_version_limit ENABLE TRIGGER USER');

        // Act
        const result = await run();

        // Assert
        const key = `accommodation/trial/${conflictVersion}/max_photos_per_unit`;
        expect(result.counts).toEqual({ versionsGranted: 0, limitsInserted: 0, conflicts: 1 });
        expect((await storedLimits())[key]).toBe(9);
    });
});
