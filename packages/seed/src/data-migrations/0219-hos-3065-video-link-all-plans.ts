import { sql } from '@repo/db';
import { PRODUCTION_PLAN_VIDEO_LINK_GRANTS } from '../catalog/next-version-entitlements.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Run on fresh databases too: the frozen SQL baseline does not insert these grants. */
export const meta = {
    name: '0219-hos-3065-video-link-all-plans',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * Grants video links to every version of the six listing plans. Unlike 0133,
 * this uses the bounded additive lane (extras 041, as in 0195) so that historical
 * versions get the grant too. Live subscriptions and queued plan changes keep
 * their version and billing option IDs; both already point at granted versions.
 * The trial, pre-trial and floor plans are not targeted, as for accommodation.
 * The key already exists in `catalog_key` (`0129_gorgeous_storm.sql`), so no
 * versioned SQL migration is needed (G3, G18). Idempotent: a version that already
 * holds the key is skipped, never overwritten.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns The number of missing grants inserted.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const grants = sql.join(
        PRODUCTION_PLAN_VIDEO_LINK_GRANTS.map(
            ({ vertical, slug, key }) => sql`(${vertical}::text, ${slug}::text, ${key}::text)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-3065', true)`);
    const result = await db.execute<{ entitlements_inserted: number }>(sql`
        with grants (vertical, slug, key) as (
            values ${grants}
        ), inserted as (
            insert into plan_version_entitlement (id, plan_version_id, key)
            select gen_random_uuid(), pv.id, g.key
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join grants g on g.vertical = pv.vertical::text and g.slug = p.slug
            where not exists (
                select 1 from plan_version_entitlement existing
                where existing.plan_version_id = pv.id and existing.key = g.key
            )
            returning plan_version_id
        )
        select count(*)::int as entitlements_inserted from inserted
    `);
    // On failure the runner rolls back the transaction-local setting.
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', '', true)`);

    const entitlementsInserted = result.rows[0]?.entitlements_inserted ?? 0;
    return {
        summary: `HOS-3065: granted can_embed_video to ${entitlementsInserted} venue/experience plan versions.`,
        counts: { entitlementsInserted }
    };
}
