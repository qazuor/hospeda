import { REFERRAL_SWEEP_DEFAULT_LIMIT, sweepReferrals } from '@repo/service-core';
import { createExtendTrial } from '@repo/verticals';
import { getClock } from '../../utils/clock.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import { getPaymentProvider } from '../../utils/payment-provider.js';
import { getTrialMachinePorts } from '../../utils/trial/trial-machine-ports.js';
import type { CronJobDefinition } from '../types.js';

/** Margin before the runner's deadline below which no new item is started. */
const REFERRAL_SWEEP_DEADLINE_MARGIN_MS = 30_000;

/**
 * The referral reward engine (HOS-3060, spec §7.4): repairs lost qualifications
 * and voids, moves `QUALIFYING` referrals past the hold, creates the rewards of
 * `QUALIFIED` ones (cap, eligibility) and applies them (courtesy month or +30
 * trial days), and retries every banked month.
 *
 * It reaches Mercado Pago (the courtesy pause), so it is `exclusive` and owns a
 * free minute among the Mercado Pago calling jobs, checked by
 * `mp-cron-stagger.guard.test.ts`.
 */
export const referralQualificationSweepJob: CronJobDefinition = {
    name: 'referral-qualification-sweep',
    description:
        'Qualify referrals past the hold, grant referral rewards and retry banked months (HOS-3060).',
    schedule: '43 * * * *',
    exclusive: true,
    enabled: true,
    timeoutMs: 240_000,
    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal, deadlineAt } = ctx;
        const clock = getClock().clock;
        if (dryRun) {
            logger.info('Dry run mode - skipping the referral sweep');
            return {
                success: true,
                message: 'Dry run - no referrals processed',
                processed: 0,
                errors: 0,
                durationMs: clock.now().getTime() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }
        try {
            const trialPorts = getTrialMachinePorts();
            const summary = await sweepReferrals(
                {
                    limit: REFERRAL_SWEEP_DEFAULT_LIMIT,
                    // Stop starting new items when cancelled or close to the runner's
                    // deadline; an item in flight finishes, the rest wait for the next run.
                    shouldStop: () =>
                        signal?.aborted === true ||
                        (deadlineAt !== undefined &&
                            deadlineAt.getTime() - Date.now() < REFERRAL_SWEEP_DEADLINE_MARGIN_MS)
                },
                {
                    clock,
                    provider: getPaymentProvider(),
                    coverageNotices: getCoverageNotices(),
                    extendTrial: createExtendTrial({
                        unitOfWork: trialPorts.unitOfWork,
                        clock,
                        afterCommit: trialPorts.afterCommit
                    }).extendTrial
                }
            );
            logger.info('Referral sweep completed', { ...summary });
            const processed =
                summary.qualificationsRepaired +
                summary.voidedPriorSubscriber +
                summary.voidedByRepair +
                summary.qualified +
                summary.rewardsCreated +
                summary.overCap +
                summary.applied +
                summary.banked;
            if (summary.stoppedEarly)
                logger.warn('Referral sweep stopped early; the next run continues', { ...summary });
            return {
                success: summary.failed === 0,
                message: `Referral sweep: ${summary.qualified} qualified, ${summary.rewardsCreated} rewarded, ${summary.applied} applied, ${summary.banked} banked`,
                processed,
                errors: summary.failed,
                durationMs: clock.now().getTime() - startedAt.getTime(),
                details: { ...summary }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Referral sweep failed', { error: message });
            return {
                success: false,
                message: `Referral sweep failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: clock.now().getTime() - startedAt.getTime(),
                details: { error: message }
            };
        }
    }
};
