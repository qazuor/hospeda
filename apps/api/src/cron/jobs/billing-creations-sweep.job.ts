import { closeProviderCancelledAttempts, runCreationsSweep } from '@repo/service-core';
import { getAnalyticsFactSink } from '../../utils/analytics/analytics-facts.js';
import { buildComplementPolicyPorts } from '../../utils/billing-complement-ports.js';
import { createScheduledChangeCollector } from '../../utils/billing-succession-ports.js';
import { getClock } from '../../utils/clock.js';
import { env } from '../../utils/env.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import { getPaymentProvider } from '../../utils/payment-provider.js';
import type { CronJobDefinition } from '../types.js';

/**
 * HOS-1610, AC:B11:23: recover unanswered authorization creations and cancel duplicate pending
 * ones. First, HOS-4525: close the pending attempts the provider already cancelled (S41).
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
        const collector = createScheduledChangeCollector();
        try {
            const cancelled = await closeProviderCancelledAttempts(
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
            const summary = await runCreationsSweep(
                { correlationId: ctx.correlationId, signal: ctx.signal },
                {
                    provider: getPaymentProvider(),
                    clock: getClock().clock,
                    returnUrl: env.HOSPEDA_SITE_URL
                }
            );
            const { failures, ...details } = summary;
            const errors = summary.rowsFailed + cancelled.failures.length;
            return {
                success: errors === 0,
                message: `Examined ${summary.rowsExamined} pending subscription creations`,
                processed: summary.rowsExamined,
                errors,
                durationMs: Date.now() - startedAt.getTime(),
                details: {
                    ...details,
                    failedSubscriptionIds: failures.map(({ subscriptionId }) => subscriptionId),
                    providerCancelled: {
                        rowsRead: cancelled.rowsRead,
                        closed: cancelled.closed,
                        stoppedOnBudget: cancelled.stoppedOnBudget,
                        failedSubscriptionIds: cancelled.failures.map(
                            ({ subscriptionId }) => subscriptionId
                        )
                    }
                }
            };
        } catch (error) {
            collector.discard();
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Billing creations sweep failed', { error: message });
            return {
                success: false,
                message: `Billing creations sweep failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: {}
            };
        }
    }
};
