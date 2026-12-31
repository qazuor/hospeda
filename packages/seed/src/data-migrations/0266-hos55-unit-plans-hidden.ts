/**
 * HOS-55 (U10.1): creates the six complex and hotel plans of the accommodation vertical, hidden
 * (`sellable = false`) and without a price, each with its current version, entitlements and
 * limits, in the runner's single transaction.
 *
 * What a plan does not declare in `UNIT_PLANS` is copied from the CURRENT version of the common
 * plan of its tier, read from the database: earlier data-migrations and the admin change it.
 *
 * Only a plan that does not exist is created. One that was already created here is left alone,
 * whatever the admin published on it since, so a second run changes nothing. A slug taken by a
 * plan created by hand is reported as a conflict and never overwritten.
 */
import { sql } from '@repo/db';
import {
    UNIT_PLAN_OWN_ENTITLEMENT_KEYS,
    UNIT_PLAN_OWN_LIMIT_KEYS,
    UNIT_PLAN_VERTICAL,
    UNIT_PLANS,
    type UnitPlanDefinition
} from '../catalog/unit-plans.js';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0266-hos55-unit-plans-hidden',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Rows returned by the mocked and real PostgreSQL drivers. */
function rowsOf(result: unknown): Array<Record<string, unknown>> {
    return (result as { rows?: Array<Record<string, unknown>> }).rows ?? [];
}

/** A parenthesised list of text parameters. */
function textList(values: readonly string[]) {
    return sql.join(
        values.map((value) => sql`${value}::text`),
        sql`, `
    );
}

/** Creates one plan with its hidden version and what the version grants. */
async function createUnitPlan(input: {
    readonly db: SeedMigrationCtx['db'];
    readonly plan: UnitPlanDefinition;
}): Promise<void> {
    const { db, plan } = input;
    const source = await db.execute(sql`
        select pv.id
        from plan_version pv
        join plan p on p.id = pv.plan_id
        where p.vertical = ${UNIT_PLAN_VERTICAL} and p.slug = ${plan.sourceSlug} and pv.current
    `);
    const sourceId = rowsOf(source)[0]?.id;
    if (sourceId === undefined) {
        throw new Error(
            `Missing plan ${UNIT_PLAN_VERTICAL}/${plan.sourceSlug} with a current version: ${plan.slug} is copied from it`
        );
    }

    await db.execute(sql`
        insert into plan (id, vertical, slug, name, pricing_order, role, family)
        values (${plan.planId}::uuid, ${UNIT_PLAN_VERTICAL}, ${plan.slug}, ${plan.name},
                ${plan.pricingOrder}::int, null, ${plan.family})
    `);
    // Its own statement, before the rows it grants: extras 041 only accepts them under a version
    // an earlier statement of this transaction created.
    await db.execute(sql`
        insert into plan_version (id, plan_id, vertical, rank, sellable, current, grace_days,
                                  trial_days, allows_pause, inherits_tourist_vip, payment_methods)
        select ${plan.versionId}::uuid, ${plan.planId}::uuid, vertical, ${plan.rank}::int, false,
               true, grace_days, trial_days, allows_pause, inherits_tourist_vip, payment_methods
        from plan_version
        where id = ${sourceId}::uuid
    `);
    await db.execute(sql`
        insert into plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
        select gen_random_uuid(), ${plan.versionId}::uuid, key, plan_quota, trial_quota
        from plan_version_entitlement
        where plan_version_id = ${sourceId}::uuid
          and key not in (${textList(UNIT_PLAN_OWN_ENTITLEMENT_KEYS)})
    `);
    await db.execute(sql`
        insert into plan_version_limit (id, plan_version_id, key, value)
        select gen_random_uuid(), ${plan.versionId}::uuid, key, value
        from plan_version_limit
        where plan_version_id = ${sourceId}::uuid
          and key not in (${textList(UNIT_PLAN_OWN_LIMIT_KEYS)})
    `);
    for (const key of plan.entitlements) {
        await db.execute(sql`
            insert into plan_version_entitlement (id, plan_version_id, key)
            values (gen_random_uuid(), ${plan.versionId}::uuid, ${key})
        `);
    }
    for (const [key, value] of Object.entries(plan.limits)) {
        await db.execute(sql`
            insert into plan_version_limit (id, plan_version_id, key, value)
            values (gen_random_uuid(), ${plan.versionId}::uuid, ${key}, ${value}::int)
        `);
    }
}

/**
 * Creates the unit plans that do not exist yet.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many plans were created, were already there, or collide with another plan.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const existing = rowsOf(
        await db.execute(sql`
            select id, slug
            from plan
            where id::text in (${textList(UNIT_PLANS.map(({ planId }) => planId))})
               or (vertical = ${UNIT_PLAN_VERTICAL}
                   and slug in (${textList(UNIT_PLANS.map(({ slug }) => slug))}))
        `)
    );
    const existingIds = new Set(existing.map(({ id }) => String(id)));
    const existingSlugs = new Set(existing.map(({ slug }) => String(slug)));

    const conflicts: string[] = [];
    let plansCreated = 0;
    let alreadyPresent = 0;
    for (const plan of UNIT_PLANS) {
        if (existingIds.has(plan.planId)) {
            alreadyPresent += 1;
        } else if (existingSlugs.has(plan.slug)) {
            conflicts.push(plan.slug);
        } else {
            await createUnitPlan({ db, plan });
            plansCreated += 1;
        }
    }
    if (conflicts.length > 0) {
        logger.warn(
            `HOS-55: another accommodation plan already uses the slug of ${conflicts.length} unit plan(s), left untouched: ${conflicts.join(', ')}`
        );
    }
    return {
        summary: `HOS-55: created ${plansCreated} hidden unit plan(s); ${alreadyPresent} already present; ${conflicts.length} slug conflict(s) left untouched.`,
        counts: { plansCreated, alreadyPresent, conflicts: conflicts.length }
    };
}
