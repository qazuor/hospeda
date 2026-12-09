import { retrySignupNewsletter } from '@repo/service-core';
import { getNewsletterConsentWriter } from '../../routes/newsletter/protected/_singletons';
import type { CronJobDefinition } from '../types';

/** Retry persisted signup consent after transient failures in the auth hooks. */
export const newsletterSignupReconciliationJob: CronJobDefinition = {
    name: 'newsletter-signup-reconciliation',
    description: 'Reconcile outstanding newsletter consent captured during signup.',
    schedule: '*/5 * * * *',
    enabled: true,
    timeoutMs: 60_000,
    handler: async ({ dryRun, startedAt, logger, signal }) => {
        let processed = 0;
        let errors = 0;
        if (!dryRun) {
            try {
                ({ processed, errors } = await retrySignupNewsletter({
                    signal,
                    service: getNewsletterConsentWriter()
                }));
            } catch {
                logger.error('Unable to scan pending newsletter signup consent');
                errors++;
            }
        }
        return {
            success: errors === 0,
            message: dryRun
                ? 'Dry run - no signup consent reconciled'
                : 'Newsletter signup reconciliation finished',
            processed,
            errors,
            durationMs: Date.now() - startedAt.getTime()
        };
    }
};
