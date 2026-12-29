/**
 * HOS-55 (U1.3): every version of the accommodation `trial` plan stores its three unit limits:
 * published complex units and hotel rooms without a cap, and a photo cap per unit.
 *
 * Without these rows the values would be derived from the sellable plans, so publishing a
 * complex or hotel plan would change them for every trial. The `pre_trial` plan receives no
 * row: plan publication refuses commercial keys there, and the draft photo cap is resolved
 * from the trial plan. Existing rows are never changed; a different existing value is reported
 * as a conflict for the owner to resolve.
 */
import { sql } from '@repo/db';
import { PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS } from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0262-hos55-unit-trial-limits',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Rows returned by the mocked and real PostgreSQL drivers. */
function rowsOf(result: unknown): Array<Record<string, unknown>> {
    return (result as { rows?: Array<Record<string, unknown>> }).rows ?? [];
}

/**
 * Adds the unit limits of the trial through the bounded additive-grant lane.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Insert counts and the number of conflicting limit rows left untouched.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const limits = sql.join(
        PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS.map(
            ({ vertical, slug, limit }) =>
                sql`(${vertical}::text, ${slug}::text, ${limit.key}::text, ${limit.value}::int)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-55', true)`);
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
        order by pv.id, existing.key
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
            `HOS-55: left ${conflicts} conflicting unit limit row(s) of the accommodation trial untouched: ${JSON.stringify(conflictVersions)}`
        );
    }
    return {
        summary: `HOS-55: set the unit limits of the accommodation trial on ${versionsGranted} trial version(s) (${limitsInserted} limits); ${conflicts} conflict(s) left untouched.`,
        counts: { versionsGranted, limitsInserted, conflicts }
    };
}
