import type { DrizzleClient } from '@repo/db';
import { ensureAccommodationFamiliesFlag } from '../data-migrations/0258-hos55-convert-permission-and-flag.js';
import { logger } from '../utils/logger.js';

/**
 * Seeds the feature flags a fresh database needs. Existing flags are never changed.
 *
 * @param input.db - Database or transaction.
 */
export async function seedFeatureFlags({ db }: { readonly db: DrizzleClient }): Promise<void> {
    const created = await ensureAccommodationFamiliesFlag({ db });
    logger.info(
        created
            ? 'Created the accommodation-families feature flag, switched off.'
            : 'The accommodation-families feature flag already exists; left untouched.'
    );
}
