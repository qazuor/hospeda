import { executeTick, NewsletterCampaignService } from '@repo/service-core';
import { getNewsletterDeliveryService } from '../../services/newsletter/delivery-factory.js';
import { createNewsletterDynamicSource } from '../../services/newsletter/dynamic-source-factory';
import { env } from '../../utils/env.js';
import { apiLogger } from '../../utils/logger.js';
import type { CronJobDefinition } from '../types.js';

/** Claim and dispatch due recurring newsletter editions every five minutes. */
export const newsletterScheduleTickJob: CronJobDefinition = {
    name: 'newsletter-schedule-tick',
    description: 'Process due recurring newsletter schedules and reconcile stale claims.',
    schedule: '*/5 * * * *',
    acceptsNewCycle: true,
    enabled: true,
    timeoutMs: 120_000,
    handler: async ({ logger, startedAt, runId, dryRun, signal, deadlineAt }) => {
        const tick = {
            now: new Date(),
            tickRunId: runId,
            shouldStop: () =>
                Boolean(signal?.aborted || (deadlineAt && Date.now() >= deadlineAt.getTime()))
        };
        const duration = () => Date.now() - startedAt.getTime();
        try {
            let counts: Awaited<ReturnType<typeof executeTick>>;
            if (dryRun) {
                counts = await executeTick({ ...tick, dryRun: true });
            } else {
                // The real delivery service also supplies renderNewsletterEmail to its worker path.
                const deliveryService = getNewsletterDeliveryService();
                if (!deliveryService) {
                    const message = 'Recurring newsletter delivery is not configured';
                    logger.error(message);
                    return {
                        success: false,
                        message,
                        processed: 0,
                        errors: 1,
                        durationMs: duration()
                    };
                }
                const port = createNewsletterDynamicSource({ siteUrl: env.HOSPEDA_SITE_URL });
                counts = await executeTick({
                    ...tick,
                    deps: {
                        port,
                        weeklyCap: env.HOSPEDA_NEWSLETTER_WEEKLY_CAP,
                        deliveryService,
                        createCampaignService: ({ port, now }) =>
                            new NewsletterCampaignService(
                                { logger: apiLogger },
                                {
                                    weeklyCap: env.HOSPEDA_NEWSLETTER_WEEKLY_CAP,
                                    deliveryService,
                                    dynamicSourcePort: port,
                                    now: () => now
                                }
                            )
                    }
                });
            }
            const stopped = tick.shouldStop();
            const message = stopped
                ? 'Newsletter schedule tick stopped at its execution budget'
                : dryRun
                  ? 'Classified due newsletter schedules (dry run)'
                  : 'Processed due newsletter schedules';
            const details = { ...counts, dryRun, stopped };
            logger.info(message, details);
            return {
                success: counts.failed === 0 && !stopped,
                message,
                processed: counts.processed,
                errors: counts.failed,
                durationMs: duration(),
                details
            };
        } catch (error) {
            const message = 'Newsletter schedule tick failed';
            logger.error(
                message,
                { error: error instanceof Error ? error.name : 'UnknownError' },
                { capture: true }
            );
            return { success: false, message, processed: 0, errors: 1, durationMs: duration() };
        }
    }
};
