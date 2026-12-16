/**
 * HOS-2705: grants promotions to the venue Basico plan and to the three experience plans.
 *
 * The owner decided on 2026-12-16 that Comer y salir and Experiencias get promotions with
 * the accommodation quota: 2 active promotions on Basico, 5 on Pro, unlimited on Premium.
 * Venue Pro (5) and Premium (unlimited) already hold both keys from HOS-2282 (0187), so
 * `PRODUCTION_PLAN_PROMOTIONS_GRANTS` lists only the four plans that lack them.
 *
 * For EVERY version of each listed plan this inserts the boolean `create_promotions`
 * entitlement and the `max_active_promotions` limit, so subscribers pinned to an older
 * version receive them too. Publishing a new version instead would leave every live
 * subscriber without promotions.
 *
 * The free / VIP model of HOS-2589 must work on experiences too, so every version of the three
 * experience plans also gets the boolean `vip_only_promotions` entitlement
 * (`PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS`), as 0191 did for accommodation and
 * venue; without it the pause sweep would pause every «Solo VIP» experience promotion.
 *
 * Uses the bounded additive-grant lane (extras 041, as 0187 and 0191 do): only keys new to
 * a version may be inserted, nothing existing is changed. Idempotent: a version that
 * already holds a key is skipped. `contentOnly`: no baseline writes these rows, so a fresh
 * database runs it for real. Both keys already exist in `catalog_key` (G3, G18).
 */
import { sql } from '@repo/db';
import {
    PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS,
    PRODUCTION_PLAN_PROMOTIONS_GRANTS
} from '../catalog/next-version-entitlements.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0223-hos-2705-promotions-grant',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** The entitlement this migration grants next to the limit. */
const GRANTED_ENTITLEMENT = 'create_promotions';

/** The «Solo VIP» entitlement granted to the experience plans (HOS-2589 D-4). */
const VIP_ONLY_ENTITLEMENT = 'vip_only_promotions';

/**
 * Grants `create_promotions` and `max_active_promotions` to every version of the plans of
 * {@link PRODUCTION_PLAN_PROMOTIONS_GRANTS}.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many entitlement and limit rows were inserted.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const grants = sql.join(
        PRODUCTION_PLAN_PROMOTIONS_GRANTS.map(
            ({ vertical, slug, limit }) =>
                sql`(${vertical}::text, ${slug}::text, ${limit.key}::text, ${limit.value}::int)`
        ),
        sql`, `
    );

    const vipOnlyPlans = sql.join(
        PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS.map(
            ({ vertical, slug }) => sql`(${vertical}::text, ${slug}::text)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2705', true)`);
    const result = await db.execute(sql`
        with grants (vertical, slug, limit_key, limit_value) as (
            values ${grants}
        ), granted_versions as (
            select pv.id, g.limit_key, g.limit_value
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join grants g on g.vertical = pv.vertical::text and g.slug = p.slug
        ), inserted_entitlements as (
            insert into plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
            select gen_random_uuid(), g.id, ${GRANTED_ENTITLEMENT}::text, null, null
            from granted_versions g
            where not exists (
                select 1 from plan_version_entitlement existing
                where existing.plan_version_id = g.id and existing.key = ${GRANTED_ENTITLEMENT}::text
            )
            returning plan_version_id
        ), vip_only_versions as (
            select pv.id
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where (pv.vertical::text, p.slug) in (${vipOnlyPlans})
        ), inserted_vip_only as (
            insert into plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
            select gen_random_uuid(), v.id, ${VIP_ONLY_ENTITLEMENT}::text, null, null
            from vip_only_versions v
            where not exists (
                select 1 from plan_version_entitlement existing
                where existing.plan_version_id = v.id and existing.key = ${VIP_ONLY_ENTITLEMENT}::text
            )
            returning plan_version_id
        ), inserted_limits as (
            insert into plan_version_limit (id, plan_version_id, key, value)
            select gen_random_uuid(), g.id, g.limit_key, g.limit_value
            from granted_versions g
            where not exists (
                select 1 from plan_version_limit existing
                where existing.plan_version_id = g.id and existing.key = g.limit_key
            )
            returning plan_version_id
        )
        select
            (select count(*)::int from inserted_entitlements) as entitlements_inserted,
            (select count(*)::int from inserted_limits) as limits_inserted,
            (select count(*)::int from inserted_vip_only) as vip_only_inserted
    `);
    // Cleared on success only: on error the runner rolls back the transaction-local setting.
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', '', true)`);

    const counts = (result as unknown as { rows?: Array<Record<string, number>> }).rows?.[0] ?? {};
    const entitlementsInserted = Number(counts.entitlements_inserted ?? 0);
    const limitsInserted = Number(counts.limits_inserted ?? 0);
    const vipOnlyInserted = Number(counts.vip_only_inserted ?? 0);
    return {
        summary: `HOS-2705: granted promotions to ${entitlementsInserted} venue and experience plan versions and Solo VIP to ${vipOnlyInserted} experience ones.`,
        counts: { entitlementsInserted, limitsInserted, vipOnlyInserted }
    };
}
