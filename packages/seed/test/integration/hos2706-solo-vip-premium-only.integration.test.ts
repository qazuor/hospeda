/**
 * HOS-2706 migration 0243 against a real, migrated PostgreSQL scratch database.
 * Migrations 0191 and 0223 grant `vip_only_promotions` to every version of the plans, exactly as
 * on a fresh database running the content migrations. The suite proves that Basico and Pro of
 * the three verticals get a new current version without the key while Premium keeps it, that
 * every other entitlement and limit is copied, that live and queued rows are re-anchored, and
 * that the migration is idempotent and fails closed on a grandfathered price.
 */
import type { DrizzleClient } from '@repo/db';
import {
    and,
    billingOptions,
    eq,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    subscriptionScheduledChanges,
    subscriptions,
    users
} from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_REMOVALS } from '../../src/catalog/next-version-entitlements.js';
import { up as up0191 } from '../../src/data-migrations/0191-hos-2589-promotion-keys-grant.js';
import { up as up0223 } from '../../src/data-migrations/0223-hos-2705-promotions-grant.js';
import { up } from '../../src/data-migrations/0243-hos-2706-solo-vip-premium-only.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2706_solo_vip' });
let pool: Pool;
let db: DrizzleClient;

type Vertical = 'accommodation' | 'venue' | 'experience';
type MigrationUp = (ctx: never) => Promise<unknown>;
const runUp = (fn: MigrationUp) => db.transaction(async (tx) => fn({ db: tx } as never));
const run = () => runUp(up as MigrationUp);
const KEY = 'vip_only_promotions';

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
    await runUp(up0191 as MigrationUp);
    await runUp(up0223 as MigrationUp);
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

async function currentVersion(vertical: Vertical, slug: string) {
    const [plan] = await db
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, vertical), eq(plans.slug, slug)));
    if (!plan) throw new Error(`Missing plan ${vertical}/${slug}`);
    const [version] = await db
        .select()
        .from(planVersions)
        .where(and(eq(planVersions.planId, plan.id), eq(planVersions.current, true)));
    if (!version) throw new Error(`Missing current version for ${slug}`);
    return { plan, version };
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

async function anchor(input: { readonly vertical: Vertical; readonly versionId: string }) {
    const [user] = await db
        .insert(users)
        .values({
            email: `hos2706-${crypto.randomUUID()}@example.com`,
            displayName: 'HOS-2706 fixture'
        })
        .returning();
    if (!user) throw new Error('user insert failed');
    const [option] = await db
        .select()
        .from(billingOptions)
        .where(
            and(
                eq(billingOptions.planVersionId, input.versionId),
                eq(billingOptions.cycle, 'monthly')
            )
        );
    if (!option) throw new Error('billing option fixture failed');
    const [row] = await db
        .insert(subscriptions)
        .values({
            userId: user.id,
            vertical: input.vertical,
            planVersionId: input.versionId,
            billingOptionId: option.id,
            paymentMethod: 'MANUAL',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning();
    if (!row) throw new Error('subscription insert failed');
    return row;
}

const rowKey = (row: { key: string; planQuota: number | null; trialQuota: number | null }) =>
    `${row.key}:${row.planQuota}:${row.trialQuota}`;

describe('HOS-2706 migration 0243 (real database)', () => {
    it('removes vip_only_promotions from Basico and Pro only, keeps the rest, moves rows, and is idempotent', async () => {
        // Arrange
        const before = new Map<string, Awaited<ReturnType<typeof currentVersion>>>();
        for (const { vertical, slug } of PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_REMOVALS) {
            const current = await currentVersion(vertical, slug);
            before.set(slug, current);
            expect((await effects(current.version.id)).entitlements.map((r) => r.key)).toContain(
                KEY
            );
        }
        const premiumBefore = [
            await currentVersion('accommodation', 'owner-premium'),
            await currentVersion('venue', 'venue-premium'),
            await currentVersion('experience', 'experience-premium')
        ];
        const oldVenueBasico = before.get('venue-basico')?.version;
        const oldExperiencePro = before.get('experience-pro')?.version;
        if (!oldVenueBasico || !oldExperiencePro) throw new Error('setup');
        const liveBasico = await anchor({ vertical: 'venue', versionId: oldVenueBasico.id });
        const livePro = await anchor({ vertical: 'experience', versionId: oldExperiencePro.id });
        const premiumSub = await anchor({
            vertical: 'venue',
            versionId: premiumBefore[1]?.version.id ?? ''
        });
        const [queuedOption] = (await effects(oldVenueBasico.id)).options.filter(
            (option) => option.cycle === 'monthly'
        );
        if (!queuedOption) throw new Error('queued option fixture failed');
        const [queued] = await db
            .insert(subscriptionScheduledChanges)
            .values({
                subscriptionId: premiumSub.id,
                targetPlanVersionId: oldVenueBasico.id,
                targetBillingOptionId: queuedOption.id,
                effectiveAt: new Date(Date.now() + 86_400_000)
            })
            .returning();
        if (!queued) throw new Error('scheduled change fixture failed');

        // Act
        const first = (await run()) as { counts?: Record<string, number> };

        // Assert: six new clean current versions, everything else copied.
        const after = new Map<string, Awaited<ReturnType<typeof currentVersion>>>();
        for (const { vertical, slug } of PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_REMOVALS) {
            const old = before.get(slug);
            const current = await currentVersion(vertical, slug);
            after.set(slug, current);
            expect(current.version.id, slug).not.toBe(old?.version.id);
            expect(current.version.sellable).toBe(old?.version.sellable);
            expect(current.version.paymentMethods).toEqual(old?.version.paymentMethods);
            const oldEffects = await effects(old?.version.id ?? '');
            const nextEffects = await effects(current.version.id);
            expect(
                nextEffects.entitlements.map((row) => row.key),
                slug
            ).not.toContain(KEY);
            expect(nextEffects.entitlements.map(rowKey).sort(), slug).toEqual(
                oldEffects.entitlements
                    .filter((row) => row.key !== KEY)
                    .map(rowKey)
                    .sort()
            );
            expect(new Map(nextEffects.limits.map((row) => [row.key, row.value]))).toEqual(
                new Map(oldEffects.limits.map((row) => [row.key, row.value]))
            );
            expect(
                nextEffects.options.map((o) => `${o.cycle}:${o.amount}/${o.currency}`).sort()
            ).toEqual(oldEffects.options.map((o) => `${o.cycle}:${o.amount}/${o.currency}`).sort());
        }
        expect(first.counts).toEqual({
            publishedVersions: 6,
            subscriptionsMoved: 2,
            scheduledChangesRemapped: 1
        });
        const [basicoRow] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, liveBasico.id));
        expect(basicoRow?.planVersionId).toBe(after.get('venue-basico')?.version.id);
        const [proRow] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, livePro.id));
        expect(proRow?.planVersionId).toBe(after.get('experience-pro')?.version.id);
        const [queuedAfter] = await db
            .select()
            .from(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.id, queued.id));
        expect(queuedAfter?.targetPlanVersionId).toBe(after.get('venue-basico')?.version.id);

        // Premium plans keep their version and the key.
        for (const premium of premiumBefore) {
            const current = await currentVersion(
                premium.plan.vertical as Vertical,
                premium.plan.slug
            );
            expect(current.version.id).toBe(premium.version.id);
            expect((await effects(current.version.id)).entitlements.map((r) => r.key)).toContain(
                KEY
            );
        }

        // A second run publishes and moves nothing.
        const second = (await run()) as { counts?: Record<string, number> };
        expect(second.counts).toEqual({
            publishedVersions: 0,
            subscriptionsMoved: 0,
            scheduledChangesRemapped: 0
        });
    });

    it('throws when a grandfathered live subscription would keep vip_only_promotions', async () => {
        // Arrange: an older, differently priced owner-basico version that still has the key.
        const { version: current } = await currentVersion('accommodation', 'owner-basico');
        const source = await effects(current.id);
        const older = await db.transaction(async (tx) => {
            const [created] = await tx
                .insert(planVersions)
                .values({
                    planId: current.planId,
                    vertical: current.vertical,
                    rank: current.rank,
                    sellable: current.sellable,
                    current: false,
                    graceDays: current.graceDays,
                    trialDays: current.trialDays,
                    allowsPause: current.allowsPause,
                    inheritsTouristVip: current.inheritsTouristVip,
                    paymentMethods: current.paymentMethods
                })
                .returning();
            if (!created) throw new Error('older version fixture failed');
            await tx.insert(planVersionEntitlements).values([
                ...source.entitlements.map(({ key, planQuota, trialQuota }) => ({
                    planVersionId: created.id,
                    key,
                    planQuota,
                    trialQuota
                })),
                { planVersionId: created.id, key: KEY, planQuota: null, trialQuota: null }
            ]);
            await tx.insert(planVersionLimits).values(
                source.limits.map(({ key, value }) => ({
                    planVersionId: created.id,
                    key,
                    value
                }))
            );
            await tx.insert(billingOptions).values(
                source.options.map(({ cycle, amount, currency }) => ({
                    planVersionId: created.id,
                    cycle,
                    amount: cycle === 'monthly' ? amount - 1 : amount,
                    currency
                }))
            );
            return created;
        });
        const blocked = await anchor({ vertical: 'accommodation', versionId: older.id });

        // Act + Assert
        await expect(run()).rejects.toThrow(
            new RegExp(`would keep ${KEY}: owner-basico version ${older.id} \\(1 live, 0 queued\\)`)
        );
        const [row] = await db.select().from(subscriptions).where(eq(subscriptions.id, blocked.id));
        expect(row?.planVersionId).toBe(older.id);
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, blocked.id));
    });
});
