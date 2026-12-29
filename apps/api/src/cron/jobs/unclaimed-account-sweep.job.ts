/**
 * Unclaimed account sweep (HOS-354 §6.7).
 *
 * Customers with an active agreement and no link yet get their activation link (HOS-3371).
 * Accounts an operator created and nobody claimed: their customer is reminded at 30 days and
 * the account is removed, with its drafts, at 60. A dry run only counts.
 *
 * Schedule: daily at 10:20 Buenos Aires time, because it sends mail.
 *
 * @module cron/jobs/unclaimed-account-sweep
 */

import type { CronJobDefinition } from '../types.js';

/** Job definition. */
export const unclaimedAccountSweepJob: CronJobDefinition = {
    name: 'unclaimed-account-sweep',
    description: 'Remind and remove accounts nobody claimed (HOS-354)',
    schedule: '20 10 * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal } = ctx;
        const durationMs = () => Date.now() - startedAt.getTime();
        try {
            // Lazy import keeps the DB singleton out of module top-level.
            const { sweepUnclaimedAccounts } = await import(
                '../../services/account-claim/unclaimed-account-sweep.js'
            );
            const result = await sweepUnclaimedAccounts({
                now: startedAt,
                dryRun,
                ...(signal ? { signal } : {})
            });
            const details = { dryRun, ...result };
            logger.info('Unclaimed account sweep completed', details);
            return {
                success: result.failed === 0,
                message: `${dryRun ? 'Dry run - ' : ''}activation links ${result.activationLinksSent}, reminded ${result.reminded}, removed ${result.removed}, failed ${result.failed}`,
                processed: result.activationLinksSent + result.reminded + result.removed,
                errors: result.failed,
                durationMs: durationMs(),
                details
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('Unclaimed account sweep failed', { error: errorMessage });
            return {
                success: false,
                message: `Unclaimed account sweep failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: durationMs(),
                details: { error: errorMessage }
            };
        }
    }
};
