/**
 * HOS-2943 migration 0241 against a real, migrated PostgreSQL scratch database.
 * The SQL baseline supplies accommodation's historical grants and 0194 supplies the
 * venue/experience ones, exactly as on a fresh database running the content migrations.
 * The suite proves Premium-only publication, live and queued re-anchoring, idempotence,
 * older-version straggler cleanup and the grandfathered-price fail-closed guard.
 */
import type { DrizzleClient } from '@repo/db';
import {
    and,
    billingOptions,
    eq,
    inArray,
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
import { PRODUCTION_PLAN_FEATURED_LISTING_REMOVALS } from '../../src/catalog/next-version-entitlements.js';
import { up as up0194 } from '../../src/data-migrations/0194-hos-2180-featured-listing-venue-experience-grant.js';
import { up } from '../../src/data-migrations/0241-hos-2943-featured-listing-premium-only.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2943_pro' });
let pool: Pool;
let db: DrizzleClient;

type Vertical = 'accommodation' | 'venue' | 'experience';
type MigrationUp = (ctx: never) => Promise<unknown>;
const runUp = (fn: MigrationUp) => db.transaction(async (tx) => fn({ db: tx } as never));
const run = () => runUp(up as MigrationUp);

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
    await runUp(up0194 as MigrationUp);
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

async function anchor(input: {
    readonly vertical: Vertical;
    readonly versionId: string;
    readonly cycle?: 'monthly' | 'annual';
    readonly status?: string;
}) {
    const [user] = await db
        .insert(users)
        .values({
            email: `hos2943-${crypto.randomUUID()}@example.com`,
            displayName: 'HOS-2943 fixture'
        })
        .returning();
    if (!user) throw new Error('user insert failed');
    const [option] = await db
        .select()
        .from(billingOptions)
        .where(
            and(
                eq(billingOptions.planVersionId, input.versionId),
                eq(billingOptions.cycle, input.cycle ?? 'monthly')
            )
        );
    if (!option) throw new Error('billing option insert fixture failed');
    const [row] = await db
        .insert(subscriptions)
        .values({
            userId: user.id,
            vertical: input.vertical,
            planVersionId: input.versionId,
            billingOptionId: option.id,
            paymentMethod: 'MANUAL',
            status: input.status ?? 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning();
    if (!row) throw new Error('subscription insert failed');
    return row;
}

const rowKey = (row: { key: string; planQuota: number | null; trialQuota: number | null }) =>
    `${row.key}:${row.planQuota}:${row.trialQuota}`;

describe('HOS-2943 migration 0241 (real database)', () => {
    it('converges a fresh baseline to Premium-only, moves live and queued rows, and is idempotent', async () => {
        // Arrange
        const before = new Map<string, Awaited<ReturnType<typeof currentVersion>>>();
        for (const { vertical, slug } of PRODUCTION_PLAN_FEATURED_LISTING_REMOVALS) {
            const current = await currentVersion(vertical, slug);
            before.set(slug, current);
            expect(
                (await effects(current.version.id)).entitlements.map((row) => row.key)
            ).toContain('featured_listing');
        }
        const premiumBefore = [
            await currentVersion('accommodation', 'owner-premium'),
            await currentVersion('venue', 'venue-premium'),
            await currentVersion('experience', 'experience-premium')
        ];
        const oldOwner = before.get('owner-pro')?.version;
        const oldVenue = before.get('venue-pro')?.version;
        const oldExperience = before.get('experience-pro')?.version;
        if (!oldOwner || !oldVenue || !oldExperience) throw new Error('setup');
        const live = [
            await anchor({ vertical: 'accommodation', versionId: oldOwner.id }),
            await anchor({ vertical: 'venue', versionId: oldVenue.id }),
            await anchor({ vertical: 'experience', versionId: oldExperience.id })
        ];
        const cancelled = await anchor({
            vertical: 'accommodation',
            versionId: oldOwner.id,
            status: 'CANCELLED'
        });
        const premiumSub = await anchor({
            vertical: 'venue',
            versionId: premiumBefore[1]?.version.id ?? ''
        });
        const [queuedOption] = (await effects(oldVenue.id)).options.filter(
            (option) => option.cycle === 'monthly'
        );
        if (!queuedOption) throw new Error('queued option fixture failed');
        const [queued] = await db
            .insert(subscriptionScheduledChanges)
            .values({
                subscriptionId: premiumSub.id,
                targetPlanVersionId: oldVenue.id,
                targetBillingOptionId: queuedOption.id,
                effectiveAt: new Date(Date.now() + 86_400_000)
            })
            .returning();
        if (!queued) throw new Error('scheduled change fixture failed');

        // Act
        const first = (await run()) as { counts?: Record<string, number> };

        // Assert: each Pro plan has one new clean current version; everything else is copied.
        const after = new Map<string, Awaited<ReturnType<typeof currentVersion>>>();
        for (const { vertical, slug } of PRODUCTION_PLAN_FEATURED_LISTING_REMOVALS) {
            const old = before.get(slug);
            const current = await currentVersion(vertical, slug);
            after.set(slug, current);
            expect(current.version.id, slug).not.toBe(old?.version.id);
            expect(current.version.rank).toBe(old?.version.rank);
            expect(current.version.sellable).toBe(old?.version.sellable);
            expect(current.version.trialDays).toBe(old?.version.trialDays);
            expect(current.version.graceDays).toBe(old?.version.graceDays);
            expect(current.version.allowsPause).toBe(old?.version.allowsPause);
            expect(current.version.inheritsTouristVip).toBe(old?.version.inheritsTouristVip);
            expect(current.version.paymentMethods).toEqual(old?.version.paymentMethods);
            const oldEffects = await effects(old?.version.id ?? '');
            const nextEffects = await effects(current.version.id);
            expect(
                nextEffects.entitlements.map((row) => row.key),
                slug
            ).not.toContain('featured_listing');
            expect(nextEffects.entitlements.map(rowKey).sort(), slug).toEqual(
                oldEffects.entitlements
                    .filter((row) => row.key !== 'featured_listing')
                    .map(rowKey)
                    .sort()
            );
            expect(new Map(nextEffects.limits.map((row) => [row.key, row.value]))).toEqual(
                new Map(oldEffects.limits.map((row) => [row.key, row.value]))
            );
            expect(
                nextEffects.options
                    .map((option) => `${option.cycle}:${option.amount}/${option.currency}`)
                    .sort()
            ).toEqual(
                oldEffects.options
                    .map((option) => `${option.cycle}:${option.amount}/${option.currency}`)
                    .sort()
            );
        }
        expect(first.counts).toEqual({
            publishedVersions: 3,
            subscriptionsMoved: 3,
            scheduledChangesRemapped: 1
        });

        for (const sub of live) {
            const [row] = await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id));
            expect(row?.planVersionId).toBe(
                after.get(
                    sub.vertical === 'accommodation'
                        ? 'owner-pro'
                        : sub.vertical === 'venue'
                          ? 'venue-pro'
                          : 'experience-pro'
                )?.version.id
            );
        }
        const [cancelledAfter] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, cancelled.id));
        expect(cancelledAfter?.planVersionId).toBe(oldOwner.id);
        const [queuedAfter] = await db
            .select()
            .from(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.id, queued.id));
        expect(queuedAfter?.targetPlanVersionId).toBe(after.get('venue-pro')?.version.id);

        for (const premium of premiumBefore) {
            const current = await currentVersion(
                premium.plan.vertical as Vertical,
                premium.plan.slug
            );
            expect(current.version.id).toBe(premium.version.id);
            expect(
                (await effects(current.version.id)).entitlements.map((row) => row.key)
            ).toContain('featured_listing');
        }

        // A second run publishes and moves nothing.
        const planIds = [...after.values()].map(({ plan }) => plan.id);
        const versionsBefore = await db
            .select()
            .from(planVersions)
            .where(inArray(planVersions.planId, planIds));
        const second = (await run()) as { counts?: Record<string, number> };
        const versionsAfter = await db
            .select()
            .from(planVersions)
            .where(inArray(planVersions.planId, planIds));
        expect(second.counts).toEqual({
            publishedVersions: 0,
            subscriptionsMoved: 0,
            scheduledChangesRemapped: 0
        });
        expect(versionsAfter).toHaveLength(versionsBefore.length);
    });

    it('re-anchors a straggler when the current version is already clean', async () => {
        // Arrange
        const { plan, version: current } = await currentVersion('accommodation', 'owner-pro');
        const older = (
            await db.select().from(planVersions).where(eq(planVersions.planId, plan.id))
        ).find((version) => !version.current);
        if (!older) throw new Error('missing older owner-pro version');
        const straggler = await anchor({ vertical: 'accommodation', versionId: older.id });

        // Act
        await run();

        // Assert
        const [row] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, straggler.id));
        expect(row?.planVersionId).toBe(current.id);
    });

    it('throws when a grandfathered live subscription would keep featured_listing', async () => {
        // Arrange: an older, differently priced owner-pro version that still has the key.
        const { version: current } = await currentVersion('accommodation', 'owner-pro');
        const sourceEffects = await effects(current.id);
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
                ...sourceEffects.entitlements.map(({ key, planQuota, trialQuota }) => ({
                    planVersionId: created.id,
                    key,
                    planQuota,
                    trialQuota
                })),
                {
                    planVersionId: created.id,
                    key: 'featured_listing',
                    planQuota: null,
                    trialQuota: null
                }
            ]);
            await tx.insert(planVersionLimits).values(
                sourceEffects.limits.map(({ key, value }) => ({
                    planVersionId: created.id,
                    key,
                    value
                }))
            );
            await tx.insert(billingOptions).values(
                sourceEffects.options.map(({ cycle, amount, currency }) => ({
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
            new RegExp(
                `would keep featured_listing: owner-pro version ${older.id} \\(1 live, 0 queued\\)`
            )
        );
        const [row] = await db.select().from(subscriptions).where(eq(subscriptions.id, blocked.id));
        expect(row?.planVersionId).toBe(older.id);
        expect(row?.billingOptionId).toBe(blocked.billingOptionId);
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, blocked.id));
    });
});
