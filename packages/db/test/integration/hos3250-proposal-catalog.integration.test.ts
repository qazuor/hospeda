/**
 * HOS-3282: the catalog of commercial proposals is read without any price
 * column, offers only quotable versions and lists a shared add-on version once.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { ProposalCatalogModel } from '../../src/models/commercial-proposal/proposal-catalog.model.ts';
import {
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    addonVersions
} from '../../src/schemas/vertical/addon-catalog.dbschema.ts';
import { addonProducts } from '../../src/schemas/vertical/addon-product.dbschema.ts';
import {
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '../../src/schemas/vertical/plan-catalog.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, getTestPool } from './helpers.ts';

const model = new ProposalCatalogModel();

/** A rank no seeded version uses. */
const BASE_RANK = 500_000_000 + Math.floor(Math.random() * 1_000_000);

beforeAll(() => {
    setDb(getTestDb());
});

afterAll(closeTestPool);

it('batches historical grants in three queries regardless of duplicate or missing ids', async () => {
    await withRecordedSql(async (tx, statements) => {
        const { retiredVersion, highVersion } = await seedPlans(tx);
        statements.length = 0;
        const rows = await model.findPlanVersions({
            planVersionIds: [retiredVersion.id, highVersion.id, retiredVersion.id, randomUUID()],
            tx
        });
        expect(rows).toHaveLength(2);
        expect(rows.find((row) => row.planVersionId === retiredVersion.id)).toMatchObject({
            current: false,
            entitlements: [{ key: 'view_basic_stats', quota: null }],
            limits: [{ key: 'max_favorites', value: 9 }]
        });
        expect(statements).toHaveLength(3);
        statements.length = 0;
        expect(await model.findPlanVersions({ planVersionIds: [], tx })).toEqual([]);
        expect(statements).toEqual([]);
    });
});

class Rollback extends Error {}

/** Runs `fn` in a rolled back transaction that records every SQL statement. */
async function withRecordedSql(
    fn: (tx: DrizzleClient, statements: string[]) => Promise<void>
): Promise<void> {
    const statements: string[] = [];
    const db = drizzle({
        client: getTestPool(),
        logger: { logQuery: (query: string) => statements.push(query) }
    });
    await db
        .transaction(async (tx) => {
            await fn(tx, statements);
            throw new Rollback();
        })
        .catch((error: unknown) => {
            if (!(error instanceof Rollback)) throw error;
        });
}

async function insertPlan(tx: DrizzleClient, privateFrom?: string) {
    const [plan] = await tx
        .insert(plans)
        .values({
            vertical: 'accommodation',
            slug: `proposal-${randomUUID()}`,
            name: 'Proposal plan',
            ...(privateFrom ? { visibility: 'PRIVATE' as const, originPlanId: privateFrom } : {})
        })
        .returning();
    if (!plan) throw new Error('plan fixture missing');
    return plan;
}

async function insertVersion(
    tx: DrizzleClient,
    input: {
        planId: string;
        rank: number;
        current: boolean;
        sellable: boolean;
        inheritsTouristVip?: boolean;
        visibility?: 'PRIVATE';
    }
) {
    const [version] = await tx
        .insert(planVersions)
        .values({ vertical: 'accommodation', trialDays: 0, allowsPause: false, ...input })
        .returning();
    if (!version) throw new Error('version fixture missing');
    return version;
}

/** Five plan versions: two quotable, one not sellable, one not current, one with a role. */
async function seedPlans(tx: DrizzleClient) {
    const high = await insertPlan(tx);
    const low = await insertPlan(tx);
    const unsellable = await insertPlan(tx);
    const retired = await insertPlan(tx);
    const highVersion = await insertVersion(tx, {
        planId: high.id,
        rank: BASE_RANK + 2,
        current: true,
        sellable: true,
        inheritsTouristVip: true
    });
    const lowVersion = await insertVersion(tx, {
        planId: low.id,
        rank: BASE_RANK + 1,
        current: true,
        sellable: true
    });
    const unsellableVersion = await insertVersion(tx, {
        planId: unsellable.id,
        rank: BASE_RANK + 3,
        current: true,
        sellable: false
    });
    const retiredVersion = await insertVersion(tx, {
        planId: retired.id,
        rank: BASE_RANK + 4,
        current: false,
        sellable: true
    });
    // Every vertical already seeds its role plans and a role never changes, so the
    // seeded trial version is made sellable: only its role keeps it out. Version
    // effects are immutable by trigger, switched off for this one update.
    await tx.execute(sql`SET LOCAL session_replication_role = replica`);
    const [roleVersion] = await tx
        .update(planVersions)
        .set({ sellable: true, rank: BASE_RANK + 5 })
        .from(plans)
        .where(
            and(
                eq(plans.id, planVersions.planId),
                eq(plans.role, 'trial'),
                eq(plans.vertical, 'accommodation'),
                eq(planVersions.current, true)
            )
        )
        .returning({ id: planVersions.id });
    if (!roleVersion) throw new Error('seeded trial version missing');
    await tx.execute(sql`SET LOCAL session_replication_role = origin`);
    await tx.insert(planVersionEntitlements).values([
        {
            planVersionId: highVersion.id,
            key: 'view_basic_stats',
            planQuota: null,
            trialQuota: null
        },
        {
            planVersionId: highVersion.id,
            key: 'publish_accommodations',
            planQuota: 7,
            trialQuota: 2
        },
        { planVersionId: retiredVersion.id, key: 'view_basic_stats' }
    ]);
    await tx.insert(planVersionLimits).values([
        { planVersionId: highVersion.id, key: 'max_accommodations', value: 3 },
        { planVersionId: retiredVersion.id, key: 'max_favorites', value: 9 }
    ]);
    return {
        high,
        highVersion,
        lowVersion,
        unsellableVersion,
        retiredVersion,
        roleVersion
    };
}

async function insertAddonVersion(tx: DrizzleClient, scopeType: 'LISTING' | 'USER' = 'LISTING') {
    const [addon] = await tx
        .insert(addons)
        .values({ slug: `proposal-${randomUUID()}`, name: 'Proposal addon' })
        .returning();
    if (!addon) throw new Error('addon fixture missing');
    const [version] = await tx
        .insert(addonVersions)
        .values({ addonId: addon.id, validity: 'WHILE_SUBSCRIPTION_ALIVE', scopeType })
        .returning();
    if (!version) throw new Error('addon version fixture missing');
    return { addon, version };
}

async function insertProduct(
    tx: DrizzleClient,
    input: {
        addonId: string;
        versionId: string;
        cycle: 'monthly' | 'annual';
        compatibleVerticals: string[];
        retiredAt?: Date;
    }
) {
    await tx.insert(addonProducts).values({
        price: 4321,
        currency: 'ARS',
        chargeKind: 'PERIODICO',
        ...input
    });
}

describe('ProposalCatalogModel - plan versions', () => {
    it('offers only current sellable versions of plans without a role, by rank', async () => {
        await withRecordedSql(async (tx) => {
            const seeded = await seedPlans(tx);

            const rows = await model.findQuotablePlanVersions({ tx });

            const mine = rows.filter((row) => row.rank >= BASE_RANK);
            expect(mine.map((row) => row.planVersionId)).toEqual([
                seeded.lowVersion.id,
                seeded.highVersion.id
            ]);
            expect(mine[1]).toEqual({
                planId: seeded.high.id,
                planVersionId: seeded.highVersion.id,
                vertical: 'accommodation',
                slug: seeded.high.slug,
                name: 'Proposal plan',
                role: null,
                rank: BASE_RANK + 2,
                sellable: true,
                current: true,
                inheritsTouristVip: true,
                entitlements: [
                    { key: 'publish_accommodations', quota: 7 },
                    { key: 'view_basic_stats', quota: null }
                ],
                limits: [{ key: 'max_accommodations', value: 3 }]
            });
            expect(mine[0]).toMatchObject({ entitlements: [], limits: [] });
        });
    });

    it('never offers a private plan, and still reads its version by id (HOS-3258 P5.6)', async () => {
        await withRecordedSql(async (tx) => {
            const seeded = await seedPlans(tx);
            const privatePlan = await insertPlan(tx, seeded.high.id);
            const privateVersion = await insertVersion(tx, {
                planId: privatePlan.id,
                rank: BASE_RANK + 6,
                visibility: 'PRIVATE',
                current: true,
                sellable: true
            });

            const rows = await model.findQuotablePlanVersions({ tx });
            const byId = await model.findPlanVersion({ planVersionId: privateVersion.id, tx });

            const offered = rows.map((row) => row.planVersionId);
            expect(offered).toContain(seeded.highVersion.id);
            expect(offered).not.toContain(privateVersion.id);
            expect(byId).toMatchObject({ planId: privatePlan.id, current: true, sellable: true });
        });
    });

    it('reads a retired version by id, with its grants, and null for an unknown id', async () => {
        await withRecordedSql(async (tx) => {
            const seeded = await seedPlans(tx);

            const retired = await model.findPlanVersion({
                planVersionId: seeded.retiredVersion.id,
                tx
            });
            const withRole = await model.findPlanVersion({
                planVersionId: seeded.roleVersion.id,
                tx
            });
            const unknown = await model.findPlanVersion({ planVersionId: randomUUID(), tx });

            expect(retired).toMatchObject({
                current: false,
                sellable: true,
                entitlements: [{ key: 'view_basic_stats', quota: null }],
                limits: [{ key: 'max_favorites', value: 9 }]
            });
            expect(withRole).toMatchObject({ role: 'trial', current: true, sellable: true });
            expect(unknown).toBeNull();
        });
    });
});

describe('ProposalCatalogModel - add-on versions', () => {
    it('lists a version shared by two products once and drops retired products', async () => {
        await withRecordedSql(async (tx) => {
            const shared = await insertAddonVersion(tx);
            const gone = await insertAddonVersion(tx);
            const partly = await insertAddonVersion(tx, 'USER');
            const base = { addonId: shared.addon.id, versionId: shared.version.id };
            await insertProduct(tx, {
                ...base,
                cycle: 'monthly',
                compatibleVerticals: ['accommodation']
            });
            await insertProduct(tx, {
                ...base,
                cycle: 'annual',
                compatibleVerticals: ['accommodation', 'venue']
            });
            await insertProduct(tx, {
                addonId: gone.addon.id,
                versionId: gone.version.id,
                cycle: 'monthly',
                compatibleVerticals: ['accommodation'],
                retiredAt: new Date('2026-01-01T00:00:00.000Z')
            });
            await insertProduct(tx, {
                addonId: partly.addon.id,
                versionId: partly.version.id,
                cycle: 'monthly',
                compatibleVerticals: ['experience']
            });
            await insertProduct(tx, {
                addonId: partly.addon.id,
                versionId: partly.version.id,
                cycle: 'annual',
                compatibleVerticals: ['venue'],
                retiredAt: new Date('2026-01-01T00:00:00.000Z')
            });
            await tx
                .insert(addonVersionEntitlements)
                .values({ addonVersionId: shared.version.id, key: 'featured_listing' });
            await tx
                .insert(addonVersionLimits)
                .values({ addonVersionId: shared.version.id, key: 'max_accommodations', value: 5 });

            const rows = await model.findSellableAddonVersions({ tx });

            const byId = (id: string) => rows.filter((row) => row.addonVersionId === id);
            expect(byId(shared.version.id)).toHaveLength(1);
            expect(byId(shared.version.id)[0]).toMatchObject({
                addonId: shared.addon.id,
                slug: shared.addon.slug,
                name: 'Proposal addon',
                scope: 'LISTING',
                entitlements: [{ key: 'featured_listing', quota: null }],
                limits: [{ key: 'max_accommodations', value: 5 }]
            });
            expect([...(byId(shared.version.id)[0]?.compatibleVerticals ?? [])].sort()).toEqual([
                'accommodation',
                'venue'
            ]);
            expect(byId(gone.version.id)).toEqual([]);
            expect(byId(partly.version.id)[0]).toMatchObject({
                scope: 'USER',
                compatibleVerticals: ['experience'],
                entitlements: [],
                limits: []
            });
        });
    });
});

describe('ProposalCatalogModel - prices', () => {
    it('never asks the database for a price, and no row carries one', async () => {
        await withRecordedSql(async (tx, statements) => {
            const seeded = await seedPlans(tx);
            const { addon, version } = await insertAddonVersion(tx);
            await insertProduct(tx, {
                addonId: addon.id,
                versionId: version.id,
                cycle: 'monthly',
                compatibleVerticals: ['accommodation']
            });
            statements.length = 0;

            const results = [
                await model.findQuotablePlanVersions({ tx }),
                await model.findPlanVersion({ planVersionId: seeded.highVersion.id, tx }),
                await model.findSellableAddonVersions({ tx })
            ];

            const reads = statements.filter((statement) => /^select/i.test(statement));
            // Plans (version, entitlements, limits) twice and add-ons once.
            expect(reads).toHaveLength(9);
            expect(reads.filter((statement) => statement.includes('"addon_product"'))).toHaveLength(
                1
            );
            for (const statement of reads) {
                expect(statement).not.toMatch(/price|currency|amount|select \*/i);
            }
            // Field names, not values: `price_alerts` is a feature key.
            const fields = new Set<string>();
            JSON.stringify(results, (key, value: unknown) => {
                fields.add(key);
                return value;
            });
            expect([...fields].filter((field) => /price|currency|amount/i.test(field))).toEqual([]);
            expect(JSON.stringify(results)).not.toContain('4321');
        });
    });
});
