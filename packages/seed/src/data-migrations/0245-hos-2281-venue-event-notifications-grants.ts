/**
 * HOS-2281: grants `venue_event_notifications` to every version of the venue Pro and Premium
 * plans, plus the monthly follower-notice cap `max_venue_event_notifications_per_month`
 * (Pro 4, Premium unlimited; key created by HOS-2259).
 *
 * The venue trial receives no row: it derives its set from the highest-rank version (owner,
 * 16/11/2026). Existing rows are never changed. A different existing cap is reported as a
 * conflict for the owner to resolve. Basico receives nothing.
 */
import { sql } from '@repo/db';
import {
    PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS
} from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0245-hos-2281-venue-event-notifications-grants',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Rows returned by the mocked and real PostgreSQL drivers. */
function rowsOf(result: unknown): Array<Record<string, unknown>> {
    return (result as { rows?: Array<Record<string, unknown>> }).rows ?? [];
}

/**
 * Adds the HOS-2281 grants through the bounded additive-grant lane.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Insert counts and the number of conflicting limit rows left untouched.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const entitlements = sql.join(
        PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS.map(
            ({ vertical, slug, key }) => sql`(${vertical}::text, ${slug}::text, ${key}::text)`
        ),
        sql`, `
    );
    const limits = sql.join(
        PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS.map(
            ({ vertical, slug, limit }) =>
                sql`(${vertical}::text, ${slug}::text, ${limit.key}::text, ${limit.value}::int)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2281', true)`);
    const inserted = await db.execute(sql`
        with entitlement_grants (vertical, slug, entitlement_key) as (
            values ${entitlements}
        ), limit_grants (vertical, slug, limit_key, limit_value) as (
            values ${limits}
        ), inserted_entitlements as (
            insert into plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
            select gen_random_uuid(), pv.id, g.entitlement_key, null, null
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join entitlement_grants g on g.vertical = pv.vertical::text and g.slug = p.slug
            where not exists (
                select 1 from plan_version_entitlement existing
                where existing.plan_version_id = pv.id and existing.key = g.entitlement_key
            )
            returning plan_version_id
        ), inserted_limits as (
            insert into plan_version_limit (id, plan_version_id, key, value)
            select gen_random_uuid(), pv.id, g.limit_key, g.limit_value
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join limit_grants g on g.vertical = pv.vertical::text and g.slug = p.slug
            where not exists (
                select 1 from plan_version_limit existing
                where existing.plan_version_id = pv.id and existing.key = g.limit_key
            )
            returning plan_version_id
        ), granted_versions as (
            select plan_version_id from inserted_entitlements
            union
            select plan_version_id from inserted_limits
        )
        select
            (select count(distinct plan_version_id)::int from granted_versions) as versions_granted,
            (select count(*)::int from inserted_entitlements) as entitlements_inserted,
            (select count(*)::int from inserted_limits) as limits_inserted
    `);
    const conflictResult = await db.execute(sql`
        with limit_grants (vertical, slug, limit_key, limit_value) as (
            values ${limits}
        )
        select pv.id as version_id, p.slug, existing.key,
               existing.value as actual_value, g.limit_value as expected_value
        from plan_version pv
        join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
        join limit_grants g on g.vertical = pv.vertical::text and g.slug = p.slug
        join plan_version_limit existing
          on existing.plan_version_id = pv.id and existing.key = g.limit_key
        where existing.value <> g.limit_value
        order by p.slug, pv.id
    `);
    // Cleared on success only: on error the runner rolls back the transaction-local setting.
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', '', true)`);

    const counts = rowsOf(inserted)[0] ?? {};
    const versionsGranted = Number(counts.versions_granted ?? 0);
    const entitlementsInserted = Number(counts.entitlements_inserted ?? 0);
    const limitsInserted = Number(counts.limits_inserted ?? 0);
    const conflictVersions = rowsOf(conflictResult).map((row) => ({
        versionId: String(row.version_id),
        slug: String(row.slug),
        key: String(row.key),
        actualValue: Number(row.actual_value),
        expectedValue: Number(row.expected_value)
    }));
    const conflicts = conflictVersions.length;
    if (conflicts > 0) {
        logger.warn(
            `HOS-2281: left ${conflicts} conflicting max_venue_event_notifications_per_month row(s) untouched: ${JSON.stringify(conflictVersions)}`
        );
    }
    return {
        summary: `HOS-2281: granted venue follower notices on ${versionsGranted} plan versions (${entitlementsInserted} entitlements, ${limitsInserted} limits); ${conflicts} conflict(s) left untouched.`,
        counts: { versionsGranted, entitlementsInserted, limitsInserted, conflicts }
    };
}
