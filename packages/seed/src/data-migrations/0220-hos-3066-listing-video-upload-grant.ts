/**
 * HOS-3066: grants the own-MP4 upload entitlement to the Professional and Premium plans of
 * the venue and experience verticals.
 *
 * Inserts each vertical's key (`can_upload_venue_video`, `can_upload_experience_video`) into
 * EVERY version of each plan in `PRODUCTION_PLAN_LISTING_VIDEO_UPLOAD_GRANTS` (`venue-pro`,
 * `venue-premium`, `experience-pro`, `experience-premium`), so subscribers pinned to an older
 * version receive it too. Publishing a new version instead would leave every live subscriber
 * without the upload. Basico gets it through the `<vertical>-video-upload` add-on
 * (`0298_hos3066_video_upload_catalog.sql`); the trial plans are deliberately absent, as in
 * 0208 for accommodation.
 *
 * The keys are boolean: each entitlement row carries no plan quota and no trial quota.
 *
 * Uses the bounded additive-grant lane (extras 041, as 0194, 0202, 0208 and 0212 do): only
 * keys new to a version may be inserted, nothing existing is changed. Idempotent: a version
 * that already holds its key is skipped. `contentOnly`: no baseline writes these rows, so a
 * fresh database runs it for real. The keys already exist in `catalog_key` (0298, G3, G18).
 */
import { sql } from '@repo/db';
import { PRODUCTION_PLAN_LISTING_VIDEO_UPLOAD_GRANTS } from '../catalog/next-version-entitlements.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0220-hos-3066-listing-video-upload-grant',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * Grants each vertical's video upload key to every version of its Pro and Premium plans.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many entitlement rows were inserted.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const grants = sql.join(
        PRODUCTION_PLAN_LISTING_VIDEO_UPLOAD_GRANTS.map(
            ({ vertical, slug, key }) => sql`(${vertical}::text, ${slug}::text, ${key}::text)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-3066', true)`);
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
        summary: `HOS-3066: granted the venue and experience video upload keys to ${entitlementsInserted} Pro and Premium plan versions.`,
        counts: { entitlementsInserted }
    };
}
