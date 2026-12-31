/**
 * HOS-55 (AC-19.5) through the real action 18 and the production catalog: the plan left with the
 * highest rank must hold every entitlement of the other plans on sale.
 */
import {
    and,
    type DrizzleClient,
    eq,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    setDb,
    sql
} from '@repo/db';
import { PermissionEnum, type PlanVersionContentInput } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    previewPlanVersion,
    publishPlanVersion
} from '../../../src/services/plan-catalog/plan-publication.service.js';
import type { Actor } from '../../../src/types/index.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';

afterAll(closeServiceTestPool);

const actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.MAINTENANCE_MODE_WRITE]
} as unknown as Actor;

const LISTING_SLUGS = [
    'owner-basico',
    'owner-pro',
    'owner-premium',
    'venue-basico',
    'venue-pro',
    'venue-premium',
    'experience-basico',
    'experience-pro',
    'experience-premium'
];

/** Runs over the production catalog only: other files leave committed plans in this database. */
const withProductionCatalog = (body: (tx: DrizzleClient) => Promise<void>) =>
    withServiceTestTransaction(async (tx) => {
        const leftovers = sql`(select pv.id from plan_version pv join plan p on p.id = pv.plan_id
            where p.role is null and p.vertical in ('accommodation', 'venue', 'experience')
              and p.slug not in (${sql.join(
                  LISTING_SLUGS.map((slug) => sql`${slug}`),
                  sql`, `
              )}))`;
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.execute(sql`create temporary table leftover_version on commit drop as
            select id from plan_version where id in ${leftovers}`);
        await tx.execute(sql`delete from plan where id in
            (select plan_id from plan_version where id in (select id from leftover_version))`);
        await tx.execute(
            sql`delete from plan_version where id in (select id from leftover_version)`
        );
        await tx.execute(sql`set local session_replication_role = origin`);
        // Action 18 opens its own transaction on the shared client: here, a savepoint of this one.
        setDb(tx);
        try {
            await body(tx);
        } finally {
            setDb(getServiceTestDb());
        }
    });

/** The plan and the content of its current version, ready to be published again. */
async function currentContent(input: {
    readonly tx: DrizzleClient;
    readonly slug: string;
}): Promise<{ readonly planId: string; readonly content: PlanVersionContentInput }> {
    const { tx, slug } = input;
    const [row] = await tx
        .select({ version: planVersions })
        .from(planVersions)
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(and(eq(plans.slug, slug), eq(planVersions.current, true)));
    if (!row) throw new Error(`Missing ${slug}`);
    const { version } = row;
    return {
        planId: version.planId,
        content: {
            rank: version.rank,
            sellable: version.sellable,
            trialDays: version.trialDays,
            graceDays: version.graceDays,
            allowsPause: version.allowsPause,
            inheritsTouristVip: version.inheritsTouristVip,
            entitlements: await tx
                .select({
                    key: planVersionEntitlements.key,
                    planQuota: planVersionEntitlements.planQuota,
                    trialQuota: planVersionEntitlements.trialQuota
                })
                .from(planVersionEntitlements)
                .where(eq(planVersionEntitlements.planVersionId, version.id)),
            limits: await tx
                .select({ key: planVersionLimits.key, value: planVersionLimits.value })
                .from(planVersionLimits)
                .where(eq(planVersionLimits.planVersionId, version.id))
        }
    };
}

const withoutKey = (content: PlanVersionContentInput, key: string): PlanVersionContentInput => ({
    ...content,
    entitlements: content.entitlements.filter((item) => item.key !== key)
});

const withKey = (content: PlanVersionContentInput, key: string): PlanVersionContentInput => ({
    ...content,
    entitlements: [...withoutKey(content, key).entitlements, { key }]
});

describe('action 18 keeps every entitlement in the highest-rank plan (AC-19.5)', () => {
    it('refuses to publish the top plan without a key another one has, and names it', async () => {
        await withProductionCatalog(async (tx) => {
            const { planId, content } = await currentContent({ tx, slug: 'owner-premium' });
            const basic = await currentContent({ tx, slug: 'owner-basico' });
            const key = basic.content.entitlements[0]?.key ?? '';
            const input = { actor, planId, content: withoutKey(content, key) };

            await expect(previewPlanVersion(input)).rejects.toThrow(key);
            await expect(publishPlanVersion(input)).rejects.toThrow(key);

            expect((await currentContent({ tx, slug: 'owner-premium' })).content).toEqual(content);
        });
    });

    it('refuses a middle plan that gains a key the top one lacks, unless it is not for sale', async () => {
        await withProductionCatalog(async (tx) => {
            const { planId, content } = await currentContent({ tx, slug: 'owner-pro' });
            const gained = withKey(content, 'view_unit_stats');

            await expect(publishPlanVersion({ actor, planId, content: gained })).rejects.toThrow(
                'view_unit_stats'
            );
            const hidden = await publishPlanVersion({
                actor,
                planId,
                content: { ...gained, sellable: false }
            });
            expect(hidden.sellable).toBe(false);
        });
    });

    it('sells a higher-rank plan only when it holds everything', async () => {
        await withProductionCatalog(async (tx) => {
            const premium = await currentContent({ tx, slug: 'owner-premium' });
            const basic = await currentContent({ tx, slug: 'owner-basico' });
            const [plan] = await tx
                .insert(plans)
                .values({
                    vertical: 'accommodation',
                    slug: 'top-rank-hotel',
                    name: 'Top',
                    family: 'HOTEL'
                })
                .returning({ id: plans.id });
            const planId = plan?.id ?? '';

            await expect(
                publishPlanVersion({ actor, planId, content: { ...basic.content, rank: 90 } })
            ).rejects.toThrow('«Top» le falta');
            const sold = await publishPlanVersion({
                // Setting a price is its own action, with its own permission.
                actor: {
                    ...actor,
                    permissions: [...actor.permissions, PermissionEnum.BILLING_SET_CYCLE_PRICE]
                },
                planId,
                content: {
                    ...withKey(premium.content, 'view_unit_stats'),
                    rank: 90,
                    // The plan is new: it has no price of an earlier version to keep (HOS-4516).
                    prices: [{ cycle: 'monthly', amount: 150_000 }]
                }
            });
            expect(sold).toMatchObject({ sellable: true, current: true, rank: 90 });
        });
    });

    it('republishes the current plans of the three listing verticals as before', async () => {
        await withProductionCatalog(async (tx) => {
            for (const slug of LISTING_SLUGS) {
                const { planId, content } = await currentContent({ tx, slug });

                const published = await publishPlanVersion({ actor, planId, content });

                expect(published, slug).toMatchObject({ planId, current: true, sellable: true });
            }
        });
    });

    it('still lets a venue top plan drop a key', async () => {
        await withProductionCatalog(async (tx) => {
            const { planId, content } = await currentContent({ tx, slug: 'venue-premium' });
            const basic = await currentContent({ tx, slug: 'venue-basico' });
            const key = basic.content.entitlements[0]?.key ?? '';

            const published = await publishPlanVersion({
                actor,
                planId,
                content: withoutKey(content, key)
            });

            expect(published.current).toBe(true);
        });
    });
});
