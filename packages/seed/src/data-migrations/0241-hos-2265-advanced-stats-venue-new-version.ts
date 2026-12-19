/**
 * HOS-2265 (D26): publishes version 2 of the `advanced-stats-venue` add-on.
 *
 * The new version grants `view_advanced_stats` AND `venue_event_stats` (a single
 * add-on that gathers the stats). Version 1 is immutable (extras 041), so this
 * migration creates version 2, re-anchors every live `addon_instance` of the
 * product to it (existing buyers pass to the new version at no extra cost — it
 * is an improvement, owner decision 2026-12-19), and points `addon_product`
 * at it so new checkouts use it.
 *
 * Idempotent and deterministic: version 2 and its entitlement rows carry fixed
 * UUIDv5 ids (`catalog/next-version-venue-event-stats-addon.ts`), guarded with
 * `WHERE NOT EXISTS`/`ON CONFLICT`, and the updates are naturally idempotent.
 * The version and its entitlements are written in the SAME transaction, which
 * is what extras 041 accepts for a new version (a same-file `addon_version`
 * INSERT excuses the child inserts — see `check-catalog-additive-grant`).
 */
import { sql } from '@repo/db';
import {
    ADVANCED_STATS_VENUE_ADDON_ID,
    ADVANCED_STATS_VENUE_NEW_VERSION_ENTITLEMENTS,
    ADVANCED_STATS_VENUE_NEW_VERSION_ID,
    ADVANCED_STATS_VENUE_PRODUCT_ID
} from '../catalog/next-version-venue-event-stats-addon.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity; `contentOnly` so fresh databases run it for real (no fixture baseline). */
export const meta = {
    name: '0241-hos-2265-advanced-stats-venue-new-version',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Rows returned by the mocked and real PostgreSQL drivers. */
function rowsOf(result: unknown): Array<Record<string, unknown>> {
    return (result as { rows?: Array<Record<string, unknown>> }).rows ?? [];
}

/**
 * Creates version 2, its entitlements, re-anchors live instances and repoints
 * the product.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns The number of re-anchored live instances.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    await db.execute(sql`
        INSERT INTO addon_version (id, addon_id, validity, validity_days, scope_type)
        SELECT ${ADVANCED_STATS_VENUE_NEW_VERSION_ID}::uuid,
               ${ADVANCED_STATS_VENUE_ADDON_ID}::uuid,
               'WHILE_SUBSCRIPTION_ALIVE', NULL, 'VERTICAL_SUBSCRIPTION'
        WHERE NOT EXISTS (
            SELECT 1 FROM addon_version WHERE id = ${ADVANCED_STATS_VENUE_NEW_VERSION_ID}::uuid
        )
    `);

    for (const entitlement of ADVANCED_STATS_VENUE_NEW_VERSION_ENTITLEMENTS) {
        await db.execute(sql`
            INSERT INTO addon_version_entitlement (id, addon_version_id, key)
            SELECT ${entitlement.id}::uuid,
                   ${ADVANCED_STATS_VENUE_NEW_VERSION_ID}::uuid,
                   ${entitlement.key}
            WHERE NOT EXISTS (
                SELECT 1 FROM addon_version_entitlement
                WHERE id = ${entitlement.id}::uuid
            )
        `);
    }

    const reanchored = await db.execute(sql`
        UPDATE addon_instance
        SET addon_version_id = ${ADVANCED_STATS_VENUE_NEW_VERSION_ID}::uuid,
            updated_at = now()
        WHERE product_id = ${ADVANCED_STATS_VENUE_PRODUCT_ID}::uuid
          AND status IN ('PENDING_AUTHORIZATION', 'ACTIVE')
        RETURNING id
    `);

    await db.execute(sql`
        UPDATE addon_product
        SET version_id = ${ADVANCED_STATS_VENUE_NEW_VERSION_ID}::uuid,
            updated_at = now()
        WHERE id = ${ADVANCED_STATS_VENUE_PRODUCT_ID}::uuid
    `);

    const instances = rowsOf(reanchored).length;
    return {
        summary: `HOS-2265: published addon:advanced-stats-venue:version:2 (view_advanced_stats + venue_event_stats); re-anchored ${instances} live instance(s) and repointed the product.`,
        counts: { instances }
    };
}
