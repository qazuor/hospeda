import { applyDueScheduledChanges, sendUnitChoiceReminders } from '@repo/service-core';
import { getClock } from '../../utils/clock.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import { getListingAccessPorts } from '../../utils/listing-access/ports.js';
import { createScheduledChangeSurplusStep } from '../../utils/listing-publication/scheduled-change-surplus-step.js';
import type { CronJobContext, CronJobDefinition } from '../types.js';

/**
 * Reminds the owners who still have units to choose (HOS-55). It never throws: a failure here must
 * not change the result of the changes already applied.
 */
async function remindUnitChoices({ logger, dryRun }: Pick<CronJobContext, 'logger' | 'dryRun'>) {
    try {
        return await sendUnitChoiceReminders(
            { dryRun },
            {
                clock: getClock().clock,
                limitAfterPlanChange: getListingAccessPorts().limitAfterPlanChange
            }
        );
    } catch (error) {
        logger.error('Unit choice reminders failed', {
            error: error instanceof Error ? error.message : String(error)
        });
        return { reminded: 0, nothingToChoose: 0, failed: 1 };
    }
}

/** Applies due subscription plan changes without contacting the payment provider. */
export const subscriptionScheduledChangeJob: CronJobDefinition = {
    name: 'subscription-scheduled-change',
    description: 'Apply due scheduled subscription changes (HOS-1577, AC:B8b:15).',
    schedule: '53 * * * *',
    enabled: true,
    timeoutMs: 120_000,
    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        if (dryRun) {
            logger.info('Dry run mode - skipping scheduled subscription changes');
            const unitReminders = await remindUnitChoices(ctx);
            return {
                success: true,
                message: 'Dry run - no scheduled change applied',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true, unitReminders }
            };
        }
        try {
            const summary = await applyDueScheduledChanges(
                { limit: 100 },
                {
                    clock: getClock().clock,
                    coverageNotices: getCoverageNotices(),
                    surplusStep: createScheduledChangeSurplusStep()
                }
            );
            const unitReminders = await remindUnitChoices(ctx);
            const durationMs = Date.now() - startedAt.getTime();
            logger.info('Due scheduled changes completed', {
                summary,
                unitReminders,
                durationMs
            });
            return {
                success: true,
                message: `Applied ${summary.applied} scheduled changes`,
                processed:
                    summary.applied + summary.waiting + summary.notApplicable + summary.failed,
                errors: summary.failed + unitReminders.failed,
                durationMs,
                details: { ...summary, unitReminders }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Due scheduled changes failed', { error: message });
            return {
                success: false,
                message: `Due scheduled changes failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: message }
            };
        }
    }
};
