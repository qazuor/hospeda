/**
 * HOS-2938: grants advanced statistics to the Premium plans of the venue and experience
 * verticals.
 *
 * Inserts the vertical `view_advanced_stats` entitlement into EVERY version of each plan in
 * `PRODUCTION_PLAN_ADVANCED_STATS_GRANTS` (`venue-premium` and `experience-premium`), so
 * subscribers pinned to an older version receive it too. Publishing a new version instead
 * would leave every live subscriber without the panel. Accommodation Premium already carries
 * the key in the V2.4b baseline; Basico and Pro get it through the `advanced-stats-<vertical>`
 * add-ons (`0288_hos2938_advanced_stats_addons.sql`); the trial plans are deliberately absent
 * (owner decision 2026-12-09).
 *
 * The key is boolean: the entitlement row carries no plan quota and no trial quota.
 *
 * Uses the bounded additive-grant lane (extras 041, as 0194, 0202 and 0208 do): only keys new
 * to a version may be inserted, nothing existing is changed. Idempotent: a version that
 * already holds the key is skipped. `contentOnly`: no baseline writes these rows, so a fresh
 * database runs it for real. The key already exists in `catalog_key` (`0129`, G3, G18).
 */
import { sql } from '@repo/db';
import { PRODUCTION_PLAN_ADVANCED_STATS_GRANTS } from '../catalog/next-version-entitlements.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0212-hos-2938-advanced-stats-premium-grant',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** The entitlement key this migration grants. */
const GRANTED_KEY = 'view_advanced_stats';

/**
 * Grants `view_advanced_stats` to every version of venue and experience Premium.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many entitlement rows were inserted.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const planPairs = sql.join(
        PRODUCTION_PLAN_ADVANCED_STATS_GRANTS.map(
            ({ vertical, slug }) => sql`(${vertical}::text, ${slug}::text)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2938', true)`);
    const result = await db.execute(sql`
        with granted_versions as (
            select pv.id
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            where (pv.vertical::text, p.slug) in (${planPairs})
        ), inserted_entitlements as (
            insert into plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
            select gen_random_uuid(), g.id, ${GRANTED_KEY}::text, null, null
            from granted_versions g
            where not exists (
                select 1 from plan_version_entitlement existing
                where existing.plan_version_id = g.id and existing.key = ${GRANTED_KEY}::text
            )
            returning plan_version_id
        )
        select (select count(*)::int from inserted_entitlements) as entitlements_inserted
    `);
    // Cleared on success only: on error the runner rolls back the transaction-local setting.
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', '', true)`);

    const counts = (result as unknown as { rows?: Array<Record<string, number>> }).rows?.[0] ?? {};
    const entitlementsInserted = Number(counts.entitlements_inserted ?? 0);
    return {
        summary: `HOS-2938: granted ${GRANTED_KEY} to ${entitlementsInserted} venue and experience Premium plan versions.`,
        counts: { entitlementsInserted }
    };
}
