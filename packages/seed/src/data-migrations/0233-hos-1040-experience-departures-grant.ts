import { sql } from '@repo/db';
import { EntitlementKeyEnum, LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Additive catalog publication, including versions pinned by existing subscribers. */
export const meta = {
    name: '0233-hos-1040-experience-departures-grant',
    group: 'required',
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Plan baseline for departures, shared with the required seed step. */
export const EXPERIENCE_DEPARTURE_GRANTS = [
    { slug: 'experience-pro', limit: 5 },
    { slug: 'experience-premium', limit: UNLIMITED_LIMIT_VALUE }
] as const;

/** Inserts only absent capability and limit rows, leaving existing versions otherwise intact. */
export async function grantExperienceDepartures({
    db
}: Pick<SeedMigrationCtx, 'db'>): Promise<SeedMigrationResult> {
    const key = EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES;
    const limitKey = LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES;
    const grants = sql.join(
        EXPERIENCE_DEPARTURE_GRANTS.map(({ slug, limit }) => sql`(${slug}::text, ${limit}::int)`),
        sql`, `
    );
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-1040', true)`);
    const result = await db.execute<{ entitlements_inserted: number; limits_inserted: number }>(sql`
        with grants (slug, max_value) as (values ${grants}), versions as (
            select pv.id, g.max_value from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join grants g on g.slug = p.slug where pv.vertical = 'experience'
        ), entitlements as (
            insert into plan_version_entitlement (plan_version_id, key)
            select v.id, ${key} from versions v where not exists (
                select 1 from plan_version_entitlement e where e.plan_version_id = v.id and e.key = ${key}
            ) returning id
        ), limits as (
            insert into plan_version_limit (plan_version_id, key, value)
            select v.id, ${limitKey}, v.max_value from versions v where not exists (
                select 1 from plan_version_limit l where l.plan_version_id = v.id and l.key = ${limitKey}
            ) returning id
        ) select (select count(*)::int from entitlements) as entitlements_inserted,
                 (select count(*)::int from limits) as limits_inserted
    `);
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', '', true)`);
    return {
        summary: 'Granted experience departures',
        counts: {
            entitlementsInserted: result.rows[0]?.entitlements_inserted ?? 0,
            limitsInserted: result.rows[0]?.limits_inserted ?? 0
        }
    };
}

/** Backfills the departure grants on deployed databases. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    return grantExperienceDepartures(ctx);
}
