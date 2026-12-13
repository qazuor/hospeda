/**
 * HOS-2709 data migration 0205 against a real, migrated PostgreSQL database. It builds
 * its own scratch database (`hospeda_it_hos2709_pub`, dropped afterwards); 0144/0176 load
 * the catalog, so 0205 starts from the Tourist VIP version they published.
 *
 * After 0205 the Tourist VIP plan has a new current version without the two legacy
 * WhatsApp entitlement keys, with every other entitlement, limit and billing option
 * copied verbatim; the previous version is no longer current and keeps its rows (the key
 * definitions and historic versions survive); a second run changes nothing.
 */
import type { DrizzleClient } from '@repo/db';
import {
    and,
    billingOptions,
    eq,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS } from '../../src/catalog/next-version-entitlements.js';
import { up } from '../../src/data-migrations/0205-hos-2709-tourist-vip-drop-whatsapp-perk.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2709_pub' });
let pool: Pool;
let db: DrizzleClient;

type MigrationUp = (ctx: never) => Promise<unknown>;
const run = () => db.transaction(async (tx) => (up as MigrationUp)({ db: tx } as unknown as never));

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

const RETIRED = new Set<string>(TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS);

async function touristVipVersions() {
    const [plan] = await db
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, 'tourist'), eq(plans.slug, 'tourist-vip')));
    if (!plan) throw new Error('Missing plan tourist/tourist-vip');
    return db.select().from(planVersions).where(eq(planVersions.planId, plan.id));
}

async function effects(versionId: string) {
    const [entitlements, limits, options] = await Promise.all([
        db
            .select()
            .from(planVersionEntitlements)
            .where(eq(planVersionEntitlements.planVersionId, versionId)),
        db.select().from(planVersionLimits).where(eq(planVersionLimits.planVersionId, versionId)),
        db.select().from(billingOptions).where(eq(billingOptions.planVersionId, versionId))
    ]);
    return { entitlements, limits, options };
}

const entitlementKey = (row: {
    key: string;
    planQuota: number | null;
    trialQuota: number | null;
}) => `${row.key}:${row.planQuota}:${row.trialQuota}`;

describe('HOS-2709 migration 0205 (real database)', () => {
    it('publishes Tourist VIP without the WhatsApp perk, copies the rest, and is idempotent', async () => {
        // Arrange
        const before = await touristVipVersions();
        const previous = before.find((version) => version.current);
        if (!previous) throw new Error('Tourist VIP has no current version');
        const previousEffects = await effects(previous.id);
        expect(previousEffects.entitlements.some(({ key }) => RETIRED.has(key))).toBe(true);

        // Act
        await run();

        // Assert
        const after = await touristVipVersions();
        const current = after.filter((version) => version.current);
        expect(current).toHaveLength(1);
        expect(after).toHaveLength(before.length + 1);
        const next = current[0];
        if (!next) throw new Error('no current version after 0205');
        expect(next.id).not.toBe(previous.id);

        const nextEffects = await effects(next.id);
        expect(nextEffects.entitlements.some(({ key }) => RETIRED.has(key))).toBe(false);
        expect(nextEffects.entitlements.map(entitlementKey).sort()).toEqual(
            previousEffects.entitlements
                .filter(({ key }) => !RETIRED.has(key))
                .map(entitlementKey)
                .sort()
        );
        expect(nextEffects.limits.map(({ key, value }) => `${key}:${value}`).sort()).toEqual(
            previousEffects.limits.map(({ key, value }) => `${key}:${value}`).sort()
        );
        expect(nextEffects.options.map(({ cycle, amount }) => `${cycle}:${amount}`).sort()).toEqual(
            previousEffects.options.map(({ cycle, amount }) => `${cycle}:${amount}`).sort()
        );
        expect(next.paymentMethods).toEqual(previous.paymentMethods);
        expect(next.sellable).toBe(previous.sellable);
        expect(next.trialDays).toBe(previous.trialDays);

        // The historic version keeps its rows: only the marketed version changes.
        const oldAfter = await effects(previous.id);
        expect(oldAfter.entitlements.map(entitlementKey).sort()).toEqual(
            previousEffects.entitlements.map(entitlementKey).sort()
        );

        // A second run changes nothing.
        await run();
        expect(await touristVipVersions()).toHaveLength(after.length);
    });
});
