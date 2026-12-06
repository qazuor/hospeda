import { accommodationVideoAssetModel } from '@repo/db';
import { supportsVideoDelivery } from '@repo/media/server';
import { runVideoCleanup } from '../../services/accommodation-video/accommodation-video.service.js';
import { getMediaProvider } from '../../services/media.js';
import type { CronJobDefinition } from '../types.js';

/** A reservation older than this never completed its upload: its provider asset is cleaned. */
const STALE_RESERVATION_MS = 60 * 60 * 1000;

/** Rows handled per run; the next run takes the rest. */
const BATCH_SIZE = 100;

/**
 * Removes at the provider the hosted accommodation videos that were deleted, rejected at
 * upload or abandoned (HOS-2033). A row leaves the queue only when the provider acknowledged
 * the removal, so a transient failure is retried on the next run. Each row only ever touches
 * its own provider asset.
 */
export const accommodationVideoCleanupJob: CronJobDefinition = {
    name: 'accommodation-video-cleanup',
    description:
        'Remove deleted, failed and abandoned accommodation videos from the media provider, retrying until it acknowledges.',
    schedule: '15 * * * *',
    enabled: true,
    timeoutMs: 300_000,
    handler: async ({ logger, startedAt, dryRun }) => {
        if (dryRun) {
            logger.info('Dry run mode - skipping accommodation video cleanup');
            return {
                success: true,
                message: 'Dry run - no accommodation video removed',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }
        const provider = getMediaProvider();
        if (provider === null || !supportsVideoDelivery(provider)) {
            logger.warn('Accommodation video cleanup skipped: media provider is not configured');
            return {
                success: true,
                message: 'Media provider not configured - nothing to clean',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime()
            };
        }
        try {
            const summary = await runVideoCleanup({
                provider,
                store: accommodationVideoAssetModel,
                now: new Date(),
                staleAfterMs: STALE_RESERVATION_MS,
                batchSize: BATCH_SIZE
            });
            if (summary.failed > 0) {
                logger.error('Accommodation video removals still pending', { ...summary });
            }
            return {
                success: summary.failed === 0,
                message: `Removed ${summary.removed} of ${summary.inspected} accommodation videos`,
                processed: summary.inspected,
                errors: summary.failed,
                durationMs: Date.now() - startedAt.getTime(),
                details: { ...summary }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Accommodation video cleanup failed', { error: message });
            return {
                success: false,
                message: 'Accommodation video cleanup failed',
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: message }
            };
        }
    }
};
