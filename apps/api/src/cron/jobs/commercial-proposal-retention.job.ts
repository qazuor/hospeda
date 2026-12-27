/**
 * Commercial proposal retention job (HOS-3323, spec section 17.1).
 *
 * Daily. Erases the personal data of proposals whose last activity is more than
 * 24 months old, one transaction per proposal, and reports only counts and ids.
 * It has no actor and writes no audit entry: `erased_at` is its record.
 *
 * @module cron/jobs/commercial-proposal-retention
 */

import { getCommercialProposalService } from '../../routes/commercial-proposals/_singletons.js';
import { getClock } from '../../utils/clock.js';
import type { CronJobDefinition } from '../types.js';

/** Daily erasure of overdue commercial proposals. */
export const commercialProposalRetentionJob: CronJobDefinition = {
    name: 'commercial-proposal-retention',
    description:
        'Erase the personal data of commercial proposals whose last activity is 24 months behind',
    schedule: '40 4 * * *', // Daily at 4:40 Buenos Aires time
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        try {
            const now = getClock().clock.now();
            const result = await getCommercialProposalService().eraseOverdue({ now, dryRun });
            const durationMs = Date.now() - startedAt.getTime();
            logger.info('Commercial proposal retention completed', { ...result, durationMs });
            return {
                success: result.errors === 0,
                message: dryRun
                    ? `Dry run: ${result.candidates} overdue proposals`
                    : `Erased ${result.erased} of ${result.candidates} overdue proposals`,
                processed: result.erased,
                errors: result.errors,
                durationMs,
                details: { ...result, dryRun }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Commercial proposal retention failed', { error: message });
            return {
                success: false,
                message: `Commercial proposal retention failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: message }
            };
        }
    }
};
