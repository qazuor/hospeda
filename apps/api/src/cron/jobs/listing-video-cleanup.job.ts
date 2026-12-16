import { supportsVideoDelivery } from '@repo/media/server';
import { VerticalEnum } from '@repo/schemas';
import {
    runVideoCleanup,
    type VideoCleanupSummary
} from '../../services/accommodation-video/accommodation-video.service.js';
import {
    getListingVideoStore,
    type ListingVideoStoreVertical
} from '../../services/listing-video/listing-video-store.js';
import { getMediaProvider } from '../../services/media.js';
import type { CronJobDefinition } from '../types.js';

/** A reservation older than this never completed its upload: its provider asset is cleaned. */
const STALE_RESERVATION_MS = 60 * 60 * 1000;

/** Rows handled per vertical and run; the next run takes the rest. */
const BATCH_SIZE = 100;

/** The verticals this job cleans, in order. Accommodation has its own job (HOS-2033). */
const VERTICALS: readonly ListingVideoStoreVertical[] = [
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
];

/**
 * Removes at the provider the hosted venue and experience videos that were deleted, rejected
 * at upload or abandoned (HOS-3066), with the rules of `accommodation-video-cleanup`. A row
 * leaves the queue only when the provider acknowledged the removal, so a transient failure is
 * retried on the next run. A vertical that throws does not stop the other one.
 */
export const listingVideoCleanupJob: CronJobDefinition = {
    name: 'listing-video-cleanup',
    description:
        'Remove deleted, failed and abandoned venue and experience videos from the media provider, retrying until it acknowledges.',
    schedule: '25 * * * *',
    enabled: true,
    timeoutMs: 300_000,
    handler: async ({ logger, startedAt, dryRun }) => {
        if (dryRun) {
            logger.info('Dry run mode - skipping listing video cleanup');
            return {
                success: true,
                message: 'Dry run - no listing video removed',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }
        const provider = getMediaProvider();
        if (provider === null || !supportsVideoDelivery(provider)) {
            logger.warn('Listing video cleanup skipped: media provider is not configured');
            return {
                success: true,
                message: 'Media provider not configured - nothing to clean',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime()
            };
        }
        const summaries: Record<string, VideoCleanupSummary | { readonly error: string }> = {};
        let inspected = 0;
        let removed = 0;
        let errors = 0;
        for (const vertical of VERTICALS) {
            try {
                const summary = await runVideoCleanup({
                    provider,
                    store: getListingVideoStore({ vertical }),
                    now: new Date(),
                    staleAfterMs: STALE_RESERVATION_MS,
                    batchSize: BATCH_SIZE
                });
                summaries[vertical] = summary;
                inspected += summary.inspected;
                removed += summary.removed;
                errors += summary.failed;
                if (summary.failed > 0) {
                    logger.error('Listing video removals still pending', { vertical, ...summary });
                }
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                summaries[vertical] = { error: message };
                errors += 1;
                logger.error('Listing video cleanup failed', { vertical, error: message });
            }
        }
        return {
            success: errors === 0,
            message: `Removed ${removed} of ${inspected} venue and experience videos`,
            processed: inspected,
            errors,
            durationMs: Date.now() - startedAt.getTime(),
            details: summaries
        };
    }
};
