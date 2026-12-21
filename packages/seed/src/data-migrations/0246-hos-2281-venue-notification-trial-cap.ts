/**
 * HOS-2281 follow-up (owner decision of 20/12/2026, question 4): the venue trial gets a cap of
 * 2 follower notices per month, stored as the closed-list trial override
 * `max_venue_event_notifications_per_month`. Provisional value, reviewed in HOS-3155.
 *
 * The trial receives NO entitlement row: `venue_event_notifications` stays derived from the
 * highest-rank version. Existing rows are never changed; a different existing value is reported
 * as a conflict for the owner to resolve.
 */
import { sql } from '@repo/db';
import { PRODUCTION_PLAN_VENUE_NOTIFICATION_TRIAL_LIMIT_GRANTS } from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0246-hos-2281-venue-notification-trial-cap',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Rows returned by the mocked and real PostgreSQL drivers. */
function rowsOf(result: unknown): Array<Record<string, unknown>> {
    return (result as { rows?: Array<Record<string, unknown>> }).rows ?? [];
}

/**
 * Adds the trial cap through the bounded additive-grant lane.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Insert counts and the number of conflicting limit rows left untouched.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const limits = sql.join(
        PRODUCTION_PLAN_VENUE_NOTIFICATION_TRIAL_LIMIT_GRANTS.map(
            ({ vertical, slug, limit }) =>
                sql`(${vertical}::text, ${slug}::text, ${limit.key}::text, ${limit.value}::int)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2281', true)`);
    const inserted = await db.execute(sql`
        with limit_grants (vertical, slug, limit_key, limit_value) as (
            values ${limits}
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
        )
        select
            (select count(distinct plan_version_id)::int from inserted_limits) as versions_granted,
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
            `HOS-2281: left ${conflicts} conflicting max_venue_event_notifications_per_month trial row(s) untouched: ${JSON.stringify(conflictVersions)}`
        );
    }
    return {
        summary: `HOS-2281: set the venue trial follower-notice cap on ${versionsGranted} trial version(s) (${limitsInserted} limits); ${conflicts} conflict(s) left untouched.`,
        counts: { versionsGranted, limitsInserted, conflicts }
    };
}
