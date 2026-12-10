/**
 * HOS-2961 data migration 0214 against a real, migrated PostgreSQL database. It builds
 * its own scratch database (`hospeda_it_hos2961_pub`, dropped afterwards); 0144/0176 load
 * the catalog and 0191 adds `max_free_visible_promotions` to the Tourist floor, as on
 * every live environment, so 0214 starts from the floor version they leave.
 *
 * After 0214 the Tourist floor has a new current version that grants
 * `can_compare_accommodations` with `max_compare_items = 2`, with every other entitlement
 * and limit copied verbatim; the previous version is no longer current and keeps its rows;
 * Tourist VIP keeps its own comparison limit; a second run changes nothing.
 */
import type { DrizzleClient } from '@repo/db';
import { and, eq, plans, planVersionEntitlements, planVersionLimits, planVersions } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT } from '../../src/catalog/next-version-entitlements.js';
import { up as up0191 } from '../../src/data-migrations/0191-hos-2589-promotion-keys-grant.js';
import { up } from '../../src/data-migrations/0214-hos-2961-free-tourist-compare.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2961_pub' });
let pool: Pool;
let db: DrizzleClient;

type MigrationUp = (ctx: never) => Promise<unknown>;
const runWith = (migration: MigrationUp) =>
    db.transaction(async (tx) => migration({ db: tx } as unknown as never));

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
    // Every live environment ran 0191 before 0214; the floor DO list requires its limit.
    await runWith(up0191 as MigrationUp);
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

async function versionsOf(slug: string) {
    const [plan] = await db
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, 'tourist'), eq(plans.slug, slug)));
    if (!plan) throw new Error(`Missing plan tourist/${slug}`);
    return db.select().from(planVersions).where(eq(planVersions.planId, plan.id));
}

async function effects(versionId: string) {
    const [entitlements, limits] = await Promise.all([
        db
            .select()
            .from(planVersionEntitlements)
            .where(eq(planVersionEntitlements.planVersionId, versionId)),
        db.select().from(planVersionLimits).where(eq(planVersionLimits.planVersionId, versionId))
    ]);
    return { entitlements, limits };
}

const entitlementKey = (row: {
    key: string;
    planQuota: number | null;
    trialQuota: number | null;
}) => `${row.key}:${row.planQuota}:${row.trialQuota}`;
const limitKey = (row: { key: string; value: number }) => `${row.key}:${row.value}`;

describe('HOS-2961 migration 0214 (real database)', () => {
    it('publishes the Tourist floor with comparison up to 2, copies the rest, and is idempotent', async () => {
        // Arrange
        const { entitlement, limit } = PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT;
        const before = await versionsOf('floor');
        const previous = before.find((version) => version.current);
        if (!previous) throw new Error('Tourist floor has no current version');
        const previousEffects = await effects(previous.id);
        expect(previousEffects.entitlements.some(({ key }) => key === entitlement.key)).toBe(false);
        const vipBefore = (await versionsOf('tourist-vip')).find((version) => version.current);
        if (!vipBefore) throw new Error('Tourist VIP has no current version');
        const vipLimitsBefore = (await effects(vipBefore.id)).limits.map(limitKey).sort();

        // Act
        await runWith(up as MigrationUp);

        // Assert
        const after = await versionsOf('floor');
        const current = after.filter((version) => version.current);
        expect(current).toHaveLength(1);
        expect(after).toHaveLength(before.length + 1);
        const next = current[0];
        if (!next) throw new Error('no current version after 0214');
        expect(next.id).not.toBe(previous.id);
        expect(next.sellable).toBe(false);
        expect(next.paymentMethods).toEqual(previous.paymentMethods);

        const nextEffects = await effects(next.id);
        expect(nextEffects.entitlements.map(entitlementKey).sort()).toEqual(
            [
                ...previousEffects.entitlements.map(entitlementKey),
                `${entitlement.key}:null:null`
            ].sort()
        );
        expect(nextEffects.limits.map(limitKey).sort()).toEqual(
            [...previousEffects.limits.map(limitKey), 'max_compare_items:2'].sort()
        );
        expect(limit).toEqual({ key: 'max_compare_items', value: 2 });

        // The historic version keeps its rows: only the current version changes.
        const oldAfter = await effects(previous.id);
        expect(oldAfter.entitlements.map(entitlementKey).sort()).toEqual(
            previousEffects.entitlements.map(entitlementKey).sort()
        );

        // Tourist VIP is untouched (keeps max_compare_items = 5 or whatever it holds).
        const vipAfter = (await versionsOf('tourist-vip')).find((version) => version.current);
        expect(vipAfter?.id).toBe(vipBefore.id);
        expect((await effects(vipBefore.id)).limits.map(limitKey).sort()).toEqual(vipLimitsBefore);

        // A second run changes nothing.
        await runWith(up as MigrationUp);
        expect(await versionsOf('floor')).toHaveLength(after.length);
    });
});
