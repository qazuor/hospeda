/**
 * Evicts the cached public responses of one accommodation and schedules the edge
 * revalidation of its page (HOS-2033: approval, rejection and deletion of a hosted video).
 * Best effort after a committed change: a failure is logged, never thrown.
 *
 * @module utils/accommodation-video/revalidate-listing
 */
import { accommodations, eq, getDb } from '@repo/db';
import { getRevalidationService } from '@repo/service-core';
import { ACCOMMODATION_CACHE_INVALIDATION_PREFIXES } from '../../middlewares/accommodation-cache-invalidation';
import { invalidateCacheByPathPrefix } from '../../middlewares/cache';
import { apiLogger } from '../logger';

/**
 * @param input.accommodationId - The listing whose public page changed.
 */
export async function revalidateAccommodationListing(input: {
    readonly accommodationId: string;
}): Promise<void> {
    for (const pathPrefix of ACCOMMODATION_CACHE_INVALIDATION_PREFIXES) {
        invalidateCacheByPathPrefix({ pathPrefix });
    }
    try {
        const rows = await getDb()
            .select({ slug: accommodations.slug })
            .from(accommodations)
            .where(eq(accommodations.id, input.accommodationId))
            .limit(1);
        const slug = rows[0]?.slug;
        if (slug) {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'accommodation',
                id: input.accommodationId,
                slug
            });
        }
    } catch (error) {
        apiLogger.warn(
            { accommodationId: input.accommodationId, error },
            'Accommodation video revalidation scheduling failed'
        );
    }
}
