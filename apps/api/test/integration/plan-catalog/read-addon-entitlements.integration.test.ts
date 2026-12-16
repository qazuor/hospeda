/**
 * HOS-3121: `readPricedAddonEntitlements` against a real database. A mocked query builder cannot
 * see a wrong join, so this inserts a live priced product whose add-on id and version id DIFFER
 * (as every real product's do) and expects the API to return the key granted by that VERSION.
 * Joining the entitlement to the product's `addon_id` instead of its `version_id` finds nothing.
 */
import {
    addonProducts,
    addons,
    addonVersionEntitlements,
    addonVersions,
    eq,
    getDb,
    inArray,
    sql
} from '@repo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPricedAddonEntitlements } from '../../../src/routes/plan-catalog/public/read-addon-entitlements';
import { testDb } from '../../e2e/setup/test-database';

/** A vertical no production add-on is compatible with, so the assertions see only our rows. */
const VERTICAL = 'tourist';
const LIVE_KEY = 'priority_support';
const RETIRED_KEY = 'custom_branding';
const slugs = ['hos3121-it-live', 'hos3121-it-retired'];

async function createAddon(input: {
    readonly slug: string;
    readonly key: string;
    readonly retired: boolean;
}) {
    // One transaction: the immutability triggers accept children only for a version created in
    // the same transaction (extras 041).
    await getDb().transaction(async (tx) => {
        const [addon] = await tx
            .insert(addons)
            .values({ slug: input.slug, name: input.slug })
            .returning();
        if (!addon) throw new Error('addon insert failed');
        const [version] = await tx
            .insert(addonVersions)
            .values({
                addonId: addon.id,
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                scopeType: 'LISTING'
            })
            .returning();
        if (!version) throw new Error('addon version insert failed');
        await tx
            .insert(addonVersionEntitlements)
            .values({ addonVersionId: version.id, key: input.key });
        await tx.insert(addonProducts).values({
            addonId: addon.id,
            versionId: version.id,
            price: 700_000,
            currency: 'ARS',
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: [VERTICAL],
            retiredAt: input.retired ? new Date() : null
        });
        // A real product's add-on id and version id differ; the join under test depends on it.
        expect(addon.id).not.toBe(version.id);
    });
}

/** Removes the fixture rows; the published-version triggers are bypassed for this cleanup only. */
async function removeFixtures() {
    await getDb().transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        const rows = await tx.select().from(addons).where(inArray(addons.slug, slugs));
        for (const { id } of rows) {
            const versions = await tx
                .select()
                .from(addonVersions)
                .where(eq(addonVersions.addonId, id));
            await tx.delete(addonProducts).where(eq(addonProducts.addonId, id));
            for (const version of versions) {
                await tx
                    .delete(addonVersionEntitlements)
                    .where(eq(addonVersionEntitlements.addonVersionId, version.id));
            }
            await tx.delete(addonVersions).where(eq(addonVersions.addonId, id));
            await tx.delete(addons).where(eq(addons.id, id));
        }
    });
}

describe('HOS-3121 readPricedAddonEntitlements (real database)', () => {
    beforeAll(async () => {
        await testDb.setup();
        await createAddon({ slug: slugs[0] as string, key: LIVE_KEY, retired: false });
        await createAddon({ slug: slugs[1] as string, key: RETIRED_KEY, retired: true });
    });

    afterAll(async () => {
        await removeFixtures();
        await testDb.teardown();
    });

    it('returns the key a live priced product grants through its version, not a retired one', async () => {
        // Act
        const keys = await readPricedAddonEntitlements({ vertical: VERTICAL });

        // Assert
        expect(keys).toEqual([LIVE_KEY]);
    });

    it('does not offer the key in a vertical the product is not compatible with', async () => {
        expect(await readPricedAddonEntitlements({ vertical: 'experience' })).not.toContain(
            LIVE_KEY
        );
    });
});
