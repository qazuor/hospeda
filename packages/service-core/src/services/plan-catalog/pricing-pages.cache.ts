import { CACHE_TAG_PRICING } from '@repo/cache-tags';
import { createLogger } from '@repo/logger';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';

const logger = createLogger('pricing-pages-cache');

/**
 * Purges the public pages that render plan prices or the add-ons on sale (`CACHE_TAG_PRICING`),
 * in every locale (HOS-4566). Without it they offer a replaced plan version, which the checkout
 * rejects, until their TTL runs out.
 *
 * Call it once per catalog write, AFTER the write committed. Best effort: it never throws,
 * because a purge failure must not report a committed write as failed.
 *
 * @param params.triggeredBy - Actor id recorded in the revalidation audit log.
 * @returns Resolves once the purge attempt finished (successfully or not).
 */
export async function purgePricingPagesCache({
    triggeredBy
}: {
    readonly triggeredBy?: string;
}): Promise<void> {
    try {
        const service = getRevalidationService();
        if (!service) return;
        await service.revalidateTags({
            tags: [CACHE_TAG_PRICING],
            triggeredBy,
            trigger: 'hook',
            entityType: 'plan_catalog'
        });
    } catch (error) {
        logger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'Pricing pages purge failed; they stay stale until their TTL'
        );
    }
}
