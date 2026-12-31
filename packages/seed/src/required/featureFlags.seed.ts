import { type DrizzleClient, featureFlags, isNull, withTransaction } from '@repo/db';
import { FEATURE_FLAG_REGISTRY } from '@repo/schemas';
import { STATUS_ICONS } from '../utils/icons.js';
import { logger } from '../utils/logger.js';

/**
 * Creates a row for every declared flag that has none, with the value the code
 * declares. A flag that already has a row is left as it is: an operator may have
 * turned it off or cut it.
 *
 * A new flag also needs a data-migration, or live databases never get its row.
 *
 * @param input.db - Database or transaction.
 * @returns The keys that were created.
 */
export async function ensureFeatureFlags({
    db
}: {
    readonly db: DrizzleClient;
}): Promise<readonly string[]> {
    const rows = await db
        .select({ key: featureFlags.key })
        .from(featureFlags)
        .where(isNull(featureFlags.deletedAt));
    const existing = new Set(rows.map(({ key }) => key));
    const missing = Object.entries(FEATURE_FLAG_REGISTRY)
        .filter(([key]) => !existing.has(key))
        .map(([key, { defaultValue, description }]) => ({
            key,
            description,
            enabled: defaultValue,
            isActive: true
        }));
    if (missing.length === 0) return [];

    const created = await db
        .insert(featureFlags)
        .values(missing)
        .onConflictDoNothing()
        .returning({ key: featureFlags.key });
    return created.map(({ key }) => key);
}

/** Seeds the feature flags the code declares (HOS-3690). Safe to run again. */
export async function seedFeatureFlags(): Promise<void> {
    const created = await withTransaction((db) => ensureFeatureFlags({ db }));
    logger.info(`${STATUS_ICONS.Success} Feature flags: ${created.length} created`);
}
