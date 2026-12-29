/**
 * HOS-55 (U10.1) against the catalog a fresh database ends with: migrations, extras, the required
 * seed and every `contentOnly` data-migration through the real runner, 0263 included.
 *
 * It lives here and not in service-core because this package owns 0263 and the scratch database
 * the real runner needs. AC-14.5 (81 directions), AC-15.6 (the trial of a common listing) and the
 * data part of AC-14.4 (hidden, without a price).
 */
import { type DrizzleClient, PlanCatalogModel, sql } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveTrialValues } from '../../../verticals/src/effective-set/trial-ratchet.js';
import type { PlanCatalogReader } from '../../../verticals/src/plan-catalog/catalog-reader.js';
import { createPlanCatalogInverse } from '../../../verticals/src/plan-catalog/plan-catalog-inverse.js';
import { UNIT_PLANS } from '../../src/catalog/unit-plans.js';
import { up } from '../../src/data-migrations/0263-hos55-unit-plans-hidden.js';
import { logger } from '../../src/utils/logger.js';
import { repoRoot, scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos55_unit_plans' });
const COMMON_SLUGS = ['owner-basico', 'owner-pro', 'owner-premium'] as const;
const UNIT_SLUGS = UNIT_PLANS.map(({ slug }) => slug);
const NINE_SLUGS = [...COMMON_SLUGS, ...UNIT_SLUGS];
const OWN_KEYS = [
    'max_complex_units',
    'max_hotel_rooms',
    'max_photos_per_unit',
    'view_unit_stats'
] as const;

/** `docs/03`, section 5. Row: from; column: to, in the order of `NINE_SLUGS`. `U` up, `D` down. */
const DIRECTIONS: Readonly<Record<string, string>> = {
    'owner-basico': 'UUUUUUUUU',
    'owner-pro': 'DUUDUUDUU',
    'owner-premium': 'DDUDDUDDU',
    'complejo-basico': 'DDDUUUUUU',
    'complejo-pro': 'DDDDUUDUU',
    'complejo-premium': 'DDDDDUDDU',
    'hotel-basico': 'DDDDDDUUU',
    'hotel-pro': 'DDDDDDDUU',
    'hotel-premium': 'DDDDDDDDU'
};

interface PlanSnapshot {
    readonly id: string;
    readonly versionId: string;
    readonly family: string | null;
    readonly rank: number;
    readonly pricingOrder: number;
    readonly sellable: boolean;
    readonly settings: Record<string, unknown>;
    readonly entitlements: Record<string, readonly [number | null, number | null]>;
    readonly limits: Record<string, number>;
    readonly prices: number;
    readonly versions: number;
}

let pool: Pool;
let db: DrizzleClient;

beforeAll(async () => {
    await database.create();
    await database.migrate();
    database.pnpm({
        cwd: repoRoot,
        args: ['--filter', '@repo/seed', 'seed', '--required', '--poi-catalog'],
        timeout: 300_000
    });
    database.pnpm({
        cwd: repoRoot,
        args: ['--filter', '@repo/seed', 'seed', '--data-migrate', '--baseline-stamp'],
        timeout: 300_000
    });
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
}, 900_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

/** Runs `body` in a transaction that is always rolled back. */
async function rolledBack(body: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    const undo = new Error('undo');
    await db
        .transaction(async (tx) => {
            await body(tx as unknown as DrizzleClient);
            throw undo;
        })
        .catch((error: unknown) => {
            if (error !== undo) throw error;
        });
}

const run = (tx: DrizzleClient) => up({ db: tx } as unknown as Parameters<typeof up>[0]);

/** Every accommodation plan without a role, by slug, with its current version. */
async function snapshot(client: DrizzleClient = db): Promise<Record<string, PlanSnapshot>> {
    const { rows } = (await client.execute(sql`
        select p.slug, p.id, pv.id as "versionId", p.family, pv.rank,
               p.pricing_order as "pricingOrder", pv.sellable,
               jsonb_build_object('graceDays', pv.grace_days, 'trialDays', pv.trial_days,
                   'allowsPause', pv.allows_pause, 'vip', pv.inherits_tourist_vip,
                   'methods', pv.payment_methods) as settings,
               (select coalesce(jsonb_object_agg(e.key, jsonb_build_array(e.plan_quota, e.trial_quota)), '{}')
                  from plan_version_entitlement e where e.plan_version_id = pv.id) as entitlements,
               (select coalesce(jsonb_object_agg(l.key, l.value), '{}')
                  from plan_version_limit l where l.plan_version_id = pv.id) as limits,
               (select count(*)::int from billing_option b
                  join plan_version any_pv on any_pv.id = b.plan_version_id
                 where any_pv.plan_id = p.id) as prices,
               (select count(*)::int from plan_version any_pv where any_pv.plan_id = p.id) as versions
          from plan p join plan_version pv on pv.plan_id = p.id and pv.current
         where p.vertical = 'accommodation' and p.role is null
    `)) as unknown as { rows: Array<PlanSnapshot & { slug: string }> };
    return Object.fromEntries(rows.map(({ slug, ...plan }) => [slug, plan]));
}

/** The production catalog model bound to one client. */
function readerOf(client: DrizzleClient): PlanCatalogReader {
    const model = new PlanCatalogModel();
    return {
        findPlanVersion: ({ id }: { id: string }) => model.findPlanVersion({ id, tx: client }),
        findPlanVersionEffects: ({ id }: { id: string }) =>
            model.findPlanVersionEffects({ id, tx: client }),
        findSellableCurrentVersions: ({ vertical }: { vertical: string }) =>
            model.findSellableCurrentVersions({ vertical, tx: client }),
        findCurrentPlanVersion: ({ planId }: { planId: string }) =>
            model.findCurrentPlanVersion({ planId, tx: client })
    } as unknown as PlanCatalogReader;
}

/** The accommodation trial a new account would start now, resolved by the production code. */
async function resolvedTrial(client: DrizzleClient): Promise<Record<string, number>> {
    const reader = readerOf(client);
    const { rows } = (await client.execute(sql`
        select p.id as "planId", pv.id as "versionId"
          from plan p join plan_version pv on pv.plan_id = p.id and pv.current
         where p.vertical = 'accommodation' and p.role = 'trial'
    `)) as unknown as { rows: Array<{ planId: string; versionId: string }> };
    const sellable = await reader.findSellableCurrentVersions({ vertical: 'accommodation' });
    const [lowest] = sellable;
    const highest = sellable.at(-1);
    const [trialPlan] = rows;
    if (!trialPlan || !lowest || !highest) throw new Error('Incomplete accommodation catalog');
    const grants = await resolveTrialValues({
        reader,
        trial: {
            userId: 'user-1',
            vertical: 'accommodation',
            trialPlanId: trialPlan.planId,
            floor: {
                entitlementsVersionId: highest.id,
                limitsVersionId: lowest.id,
                trialPlanVersionId: trialPlan.versionId
            }
        }
    });
    return Object.fromEntries(grants.map(({ key, value }) => [key, value]));
}

/** Publishes a sellable copy of each unit plan's current version, as the launch will. */
async function sellUnitPlans(tx: DrizzleClient): Promise<void> {
    for (const { slug } of UNIT_PLANS) {
        const { rows } = (await tx.execute(sql`
            select pv.id from plan_version pv join plan p on p.id = pv.plan_id
             where p.vertical = 'accommodation' and p.slug = ${slug} and pv.current
        `)) as unknown as { rows: Array<{ id: string }> };
        const from = rows[0]?.id;
        await tx.execute(sql`update plan_version set current = false where id = ${from}`);
        const inserted = (await tx.execute(sql`
            insert into plan_version (plan_id, vertical, rank, sellable, current, grace_days,
                                      trial_days, allows_pause, inherits_tourist_vip, payment_methods)
            select plan_id, vertical, rank, true, true, grace_days, trial_days, allows_pause,
                   inherits_tourist_vip, payment_methods
              from plan_version where id = ${from}
            returning id
        `)) as unknown as { rows: Array<{ id: string }> };
        const to = inserted.rows[0]?.id;
        await tx.execute(sql`
            insert into plan_version_entitlement (plan_version_id, key, plan_quota, trial_quota)
            select ${to}::uuid, key, plan_quota, trial_quota
              from plan_version_entitlement where plan_version_id = ${from}`);
        await tx.execute(sql`
            insert into plan_version_limit (plan_version_id, key, value)
            select ${to}::uuid, key, value from plan_version_limit where plan_version_id = ${from}`);
    }
}

/** Removes the unit plans, which only a scratch database can do: their rows are immutable. */
async function removeUnitPlans(tx: DrizzleClient): Promise<void> {
    const ids = sql.join(
        UNIT_PLANS.map(({ planId }) => sql`${planId}::uuid`),
        sql`, `
    );
    const versions = sql`(select id from plan_version where plan_id in (${ids}))`;
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.execute(
        sql`delete from plan_version_entitlement where plan_version_id in ${versions}`
    );
    await tx.execute(sql`delete from plan_version_limit where plan_version_id in ${versions}`);
    await tx.execute(sql`delete from plan_version where plan_id in (${ids})`);
    await tx.execute(sql`delete from plan where id in (${ids})`);
    await tx.execute(sql`set local session_replication_role = origin`);
}

const without = <T>(record: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(
        Object.entries(record).filter(([key]) => !(OWN_KEYS as readonly string[]).includes(key))
    );

describe('0263 — the six hidden unit plans on a fresh database (HOS-55, U10.1)', () => {
    it('creates them hidden, with one version, their declared values and no price (AC-14.4)', async () => {
        const plans = await snapshot();

        expect(Object.keys(plans).sort()).toEqual([...NINE_SLUGS].sort());
        for (const declared of UNIT_PLANS) {
            const plan = plans[declared.slug];
            expect(plan, declared.slug).toMatchObject({
                id: declared.planId,
                versionId: declared.versionId,
                family: declared.family,
                rank: declared.rank,
                pricingOrder: declared.pricingOrder,
                sellable: false,
                prices: 0,
                versions: 1
            });
            const own = { ...plan?.limits, ...plan?.entitlements };
            expect(
                Object.fromEntries(OWN_KEYS.filter((key) => key in own).map((k) => [k, own[k]])),
                declared.slug
            ).toEqual({
                ...declared.limits,
                ...Object.fromEntries(declared.entitlements.map((key) => [key, [null, null]]))
            });
        }
        for (const slug of COMMON_SLUGS)
            expect(plans[slug]).toMatchObject({ family: 'SINGLE', sellable: true });
    });

    it('equals the common plan of its tier in everything it does not declare', async () => {
        const plans = await snapshot();

        for (const { slug, sourceSlug } of UNIT_PLANS) {
            const plan = plans[slug];
            const source = plans[sourceSlug];
            if (!plan || !source) throw new Error(`Missing ${slug} or ${sourceSlug}`);
            expect(Object.keys(source.entitlements).length).toBeGreaterThan(0);
            expect(plan.settings, slug).toEqual(source.settings);
            expect(without(plan.entitlements), slug).toEqual(source.entitlements);
            expect(without(plan.limits), slug).toEqual(source.limits);
        }
    });

    it('gives hotel-premium every entitlement of the other eight', async () => {
        const plans = await snapshot();
        const top = Object.keys(plans['hotel-premium']?.entitlements ?? {});

        for (const slug of NINE_SLUGS)
            expect(top, slug).toEqual(
                expect.arrayContaining(Object.keys(plans[slug]?.entitlements ?? {}))
            );
    });

    it('decides the 81 directions of docs/03, section 5 (AC-14.5)', async () => {
        const plans = await snapshot();
        const inverse = createPlanCatalogInverse({ reader: readerOf(db) });
        const actual: Record<string, string> = {};

        for (const from of NINE_SLUGS) {
            let row = '';
            for (const to of NINE_SLUGS) {
                const { direction } = await inverse.changeDirection({
                    fromPlanVersionId: plans[from]?.versionId ?? '',
                    toPlanVersionId: plans[to]?.versionId ?? ''
                });
                row += direction === 'UP' ? 'U' : 'D';
            }
            actual[from] = row;
        }

        expect(actual).toEqual(DIRECTIONS);
    });

    it('never offers a hidden plan nor derives the trial from one', async () => {
        const reader = readerOf(db);
        const hidden = new Set(UNIT_PLANS.map(({ versionId }) => versionId));

        const sellable = await reader.findSellableCurrentVersions({ vertical: 'accommodation' });

        expect(sellable).toHaveLength(3);
        expect(sellable.filter(({ id }) => hidden.has(id))).toEqual([]);
        await rolledBack(async (tx) => {
            const withHidden = await resolvedTrial(tx);
            await removeUnitPlans(tx);
            expect(await resolvedTrial(tx)).toEqual(withHidden);
        });
    });

    it('keeps the trial of a common listing once the nine plans are sold (AC-15.6)', async () => {
        const before = await resolvedTrial(db);
        expect(before).toMatchObject({ max_accommodations: 1, max_photos_per_unit: 5 });

        await rolledBack(async (tx) => {
            await sellUnitPlans(tx);
            const reader = readerOf(tx);
            expect(
                await reader.findSellableCurrentVersions({ vertical: 'accommodation' })
            ).toHaveLength(9);

            // The only addition is the unit statistics permission, which a common listing has no
            // units to use with.
            expect(await resolvedTrial(tx)).toEqual({
                ...before,
                view_unit_stats: Number.POSITIVE_INFINITY
            });
        });
    });
});

describe('0263 — a second run and a catalog edited from the admin', () => {
    it('changes nothing when it runs again', async () => {
        await rolledBack(async (tx) => {
            const before = await snapshot(tx);

            const result = await run(tx);

            expect(result.counts).toEqual({ plansCreated: 0, alreadyPresent: 6, conflicts: 0 });
            expect(await snapshot(tx)).toEqual(before);
        });
    });

    it('does not undo a plan already published for sale and renamed', async () => {
        await rolledBack(async (tx) => {
            await sellUnitPlans(tx);
            await tx.execute(
                sql`update plan set slug = 'hotel-grande' where id = ${UNIT_PLANS[5]?.planId}`
            );
            const before = await snapshot(tx);

            const result = await run(tx);

            expect(result.counts).toEqual({ plansCreated: 0, alreadyPresent: 6, conflicts: 0 });
            expect(await snapshot(tx)).toEqual(before);
        });
    });

    it('keeps the plans an admin created, one of them with a taken slug', async () => {
        const warning = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
        await rolledBack(async (tx) => {
            await removeUnitPlans(tx);
            for (const [slug, family, rank] of [
                ['hotel-pro', 'HOTEL', 80],
                ['cabanas-del-admin', 'COMPLEX', 40]
            ] as const) {
                await tx.execute(sql`
                    with created as (
                        insert into plan (vertical, slug, name, pricing_order, family)
                        values ('accommodation', ${slug}, 'Del admin', 4, ${family}) returning id
                    )
                    insert into plan_version (plan_id, vertical, rank, sellable, current, trial_days,
                                              allows_pause)
                    select id, 'accommodation', ${rank}::int, true, true, 0, true from created`);
            }
            const before = await snapshot(tx);

            const result = await run(tx);
            const after = await snapshot(tx);

            expect(result.counts).toEqual({ plansCreated: 5, alreadyPresent: 0, conflicts: 1 });
            expect(warning).toHaveBeenCalledWith(expect.stringContaining('hotel-pro'));
            for (const slug of Object.keys(before)) expect(after[slug]).toEqual(before[slug]);
            expect(Object.keys(after)).toHaveLength(Object.keys(before).length + 5);
        });
        warning.mockRestore();
    });

    it('creates no plan when a common plan of a tier has no current version', async () => {
        await rolledBack(async (tx) => {
            await removeUnitPlans(tx);
            await tx.execute(sql`
                update plan_version set current = false
                 where plan_id = (select id from plan where vertical = 'accommodation' and slug = 'owner-premium')`);

            await expect(run(tx)).rejects.toThrow('Missing plan accommodation/owner-premium');
        });
    });
});
