/**
 * HOS-2729: grants the formatted-description entitlement to the Professional and Premium plans
 * of the venue and experience verticals (owner decision, 2026-11-30: the three verticals work
 * like accommodation, where Basico shows the description as plain text).
 *
 * Inserts `can_use_rich_description` into EVERY version of each plan in
 * `PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS` (`venue-pro`, `venue-premium`, `experience-pro`,
 * `experience-premium`), so subscribers pinned to an older version keep the formatted text the
 * public page now gates (`basicInfo.richDescription` trait of the listing catalog). Basico gets
 * nothing: before this migration NO venue or experience plan carried the key, so there is no
 * Basico grant to remove; the gate alone makes Basico plain.
 *
 * The key is boolean: the entitlement row carries no plan quota and no trial quota.
 *
 * Uses the bounded additive-grant lane (extras 041, as 0194, 0202, 0208, 0212 and 0220 do):
 * only keys new to a version may be inserted, nothing existing is changed. Idempotent: a
 * version that already holds the key is skipped. `contentOnly`: no baseline writes these rows,
 * so a fresh database runs it for real. The key already exists in `catalog_key` (G3, G18).
 */
import { sql } from '@repo/db';
import { PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS } from '../catalog/next-version-entitlements.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0222-hos-2729-rich-description-venue-experience-grant',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * Grants the rich-description key to every version of the Pro and Premium plans of venue and experience.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many entitlement rows were inserted.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const grants = sql.join(
        PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS.map(
            ({ vertical, slug, key }) => sql`(${vertical}::text, ${slug}::text, ${key}::text)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2729', true)`);
    const result = await db.execute(sql`
        with grants (vertical, slug, key) as (
            values ${grants}
        ), granted_versions as (
            select pv.id, g.key
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join grants g on g.vertical = pv.vertical::text and g.slug = p.slug
        ), inserted_entitlements as (
            insert into plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
            select gen_random_uuid(), g.id, g.key, null, null
            from granted_versions g
            where not exists (
                select 1 from plan_version_entitlement existing
                where existing.plan_version_id = g.id and existing.key = g.key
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
        summary: `HOS-2729: granted the rich description key to ${entitlementsInserted} venue and experience Pro and Premium plan versions.`,
        counts: { entitlementsInserted }
    };
}
