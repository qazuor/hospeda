import { closeProviderCancelledAttempts, runCreationsSweep } from '@repo/service-core';
import { getAnalyticsFactSink } from '../../utils/analytics/analytics-facts.js';
import { buildComplementPolicyPorts } from '../../utils/billing-complement-ports.js';
import { createScheduledChangeCollector } from '../../utils/billing-succession-ports.js';
import { getClock } from '../../utils/clock.js';
import { env } from '../../utils/env.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import { getPaymentProvider } from '../../utils/payment-provider.js';
import type { CronJobContext, CronJobDefinition } from '../types.js';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Recovers the unanswered creations; a throw is returned, so the other step still runs. */
async function sweepCreations(ctx: CronJobContext) {
    try {
        const summary = await runCreationsSweep(
            { correlationId: ctx.correlationId, signal: ctx.signal },
            {
                provider: getPaymentProvider(),
                clock: getClock().clock,
                returnUrl: env.HOSPEDA_SITE_URL
            }
        );
        return { summary, failure: null };
    } catch (error) {
        return { summary: null, failure: messageOf(error) };
    }
}

/** Closes the attempts the provider cancelled (S41), with S40's ports for the predecessor. */
async function closeCancelledAttempts(ctx: CronJobContext) {
    const collector = createScheduledChangeCollector();
    try {
        const summary = await closeProviderCancelledAttempts(
            { signal: ctx.signal },
            {
                provider: getPaymentProvider(),
                clock: getClock().clock,
                billingFacts: getAnalyticsFactSink(),
                retainedPayments: {
                    coverageNotices: getCoverageNotices(),
                    complements: buildComplementPolicyPorts(),
                    scheduledChangeApplier: collector.applier
                }
            }
        );
        await collector.finish();
        return { summary, failure: null };
    } catch (error) {
        collector.discard();
        return { summary: null, failure: messageOf(error) };
    }
}

/**
 * HOS-1610, AC:B11:23: recover unanswered authorization creations and cancel duplicate pending
 * ones. Then, HOS-4525: close the pending attempts the provider already cancelled (S41). It goes
 * second so a provider outage never takes the budget of the recovery, which has its own backoff.
 */
export const billingCreationsSweepJob: CronJobDefinition = {
    name: 'billing-creations-sweep',
    description:
        'Recover unanswered subscription creations and cancel duplicates (HOS-1610, AC:B11:23)',
    schedule: '1-59/5 * * * *',
    exclusive: true,
    enabled: true,
    timeoutMs: 120_000,
    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        if (dryRun) {
            logger.info('Dry run mode - skipping billing creations sweep');
            return {
                success: true,
                message: 'Dry run - no creations swept',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }
        const outcomes = [await sweepCreations(ctx), await closeCancelledAttempts(ctx)] as const;
        const [creations, cancelled] = outcomes;
        const failedSteps = outcomes.flatMap(({ failure }) => (failure ? [failure] : []));
        for (const failure of failedSteps)
            logger.error('Billing creations sweep failed', { error: failure });
        const errors =
            failedSteps.length +
            (creations.summary?.rowsFailed ?? 0) +
            (cancelled.summary?.failures.length ?? 0);
        const { failures = [], ...details } = creations.summary ?? {};
        return {
            success: errors === 0,
            message:
                failedSteps.length > 0
                    ? `Billing creations sweep failed: ${failedSteps.join('; ')}`
                    : `Examined ${creations.summary?.rowsExamined ?? 0} pending subscription creations`,
            processed: creations.summary?.rowsExamined ?? 0,
            errors,
            durationMs: Date.now() - startedAt.getTime(),
            details: {
                ...details,
                failedSubscriptionIds: failures.map(({ subscriptionId }) => subscriptionId),
                ...(cancelled.summary && {
                    providerCancelled: {
                        rowsRead: cancelled.summary.rowsRead,
                        closed: cancelled.summary.closed,
                        stoppedOnBudget: cancelled.summary.stoppedOnBudget,
                        stoppedOnProvider: cancelled.summary.stoppedOnProvider,
                        failedSubscriptionIds: cancelled.summary.failures.map(
                            ({ subscriptionId }) => subscriptionId
                        )
                    }
                })
            }
        };
    }
};
