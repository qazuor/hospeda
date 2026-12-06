/**
 * HOS-2783: gives the trial plans their WhatsApp trial limit.
 *
 * Inserts `max_whatsapp_interactions_per_trial = 50` (owner decision 2026-12-06) into
 * EVERY version of each plan in `PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS` (the trial plan
 * of accommodation, venue and experience). Every version, not only the current one: a
 * running trial's floor points at an older trial-plan version and the ratchet compares
 * against it.
 *
 * The key counts over the trial window (`trial_period`). The trial plan derives its
 * entitlements (WhatsApp access comes from the Premium derivation, data-migration 0202)
 * and stores limits only as overrides from a closed list, which HOS-2783 extended with
 * this key (`TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL`).
 *
 * Uses the bounded additive-grant lane (extras 041, as 0202 does): only keys new to a
 * version may be inserted, nothing existing is changed. Idempotent: a version that
 * already holds the key is skipped. `contentOnly`: no baseline writes these rows, so a
 * fresh database runs it for real. The key reaches `catalog_key` through the versioned
 * migration `0272_hos2783_counting_window.sql`, which `db:migrate` applies before
 * `db:seed:migrate` (G3, G18).
 */
import { sql } from '@repo/db';
import { PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS } from '../catalog/next-version-entitlements.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0204-hos-2783-whatsapp-trial-limit',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * Inserts `max_whatsapp_interactions_per_trial` into every version of the three trial
 * plans that do not hold it yet.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many limit rows were inserted.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const limits = sql.join(
        PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS.map(
            ({ vertical, slug, limit }) =>
                sql`(${vertical}::text, ${slug}::text, ${limit.key}::text, ${limit.value}::int)`
        ),
        sql`, `
    );

    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2783', true)`);
    const result = await db.execute(sql`
        with limits (vertical, slug, limit_key, limit_value) as (
            values ${limits}
        ), target_versions as (
            select pv.id, l.limit_key, l.limit_value
            from plan_version pv
            join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
            join limits l on l.vertical = pv.vertical::text and l.slug = p.slug
        ), inserted_limits as (
            insert into plan_version_limit (id, plan_version_id, key, value)
            select gen_random_uuid(), t.id, t.limit_key, t.limit_value
            from target_versions t
            where not exists (
                select 1 from plan_version_limit existing
                where existing.plan_version_id = t.id and existing.key = t.limit_key
            )
            returning plan_version_id
        )
        select (select count(*)::int from inserted_limits) as limits_inserted
    `);
    // Cleared on success only: on error the runner rolls back the transaction-local setting.
    await db.execute(sql`select set_config('hospeda.catalog_additive_grant', '', true)`);

    const counts = (result as unknown as { rows?: Array<Record<string, number>> }).rows?.[0] ?? {};
    const limitsInserted = Number(counts.limits_inserted ?? 0);
    return {
        summary: `HOS-2783: granted max_whatsapp_interactions_per_trial to ${limitsInserted} trial plan versions.`,
        counts: { limitsInserted }
    };
}
