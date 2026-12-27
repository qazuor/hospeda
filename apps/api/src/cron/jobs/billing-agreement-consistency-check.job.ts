import { runAgreementConsistencyCheck } from '@repo/service-core';
import { getClock } from '../../utils/clock.js';
import { buildBillingCoveragePorts } from '../../utils/listing-access/billing-coverage.js';
import { createBootstrapCoverageReader } from '../../utils/listing-access/bootstrap-coverage-reader.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import type { CronJobDefinition } from '../types.js';

/**
 * HOS-3601 (A2.64): the hourly agreement consistency check. It compares every agreement child
 * with its payer, closes children left behind by an ended payer and marks add-ons on agreement
 * verticals. Non-exclusive by design: two overlapping runs are harmless because the row locks
 * serialize them and an open reconciliation mark accumulates instead of duplicating. It never
 * calls the provider in this phase, so the MP stagger guard reserves minute 38 through its pending
 * list, not this job. It wires the real `listing` port (check (b) fails loudly without it) and
 * the real coverage notices, so a closed child still reaches the coverage listeners.
 */
export const billingAgreementConsistencyCheckJob: CronJobDefinition = {
    name: 'billing-agreement-consistency-check',
    description:
        'Compare agreement children with their payer, promote or mark stale APPLYING versions, and mark add-ons on agreement verticals (HOS-2211).',
    schedule: '38 * * * *',
    exclusive: false,
    enabled: true,
    timeoutMs: 120_000,
    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        try {
            const { listing } = buildBillingCoveragePorts({
                reader: createBootstrapCoverageReader()
            }).ports;
            const result = await runAgreementConsistencyCheck(
                {
                    now: getClock().clock.now(),
                    dryRun
                },
                { listing, coverageNotices: getCoverageNotices() }
            );
            const checks = [
                result.misalignedChildren,
                result.orphanedChildren,
                result.addonOnChild,
                result.duplicatedTouristVip
            ];
            const processed = checks.reduce((sum, check) => sum + check.subscriptionIds.length, 0);
            const failedPayerIds = checks.flatMap((check) => check.failedPayerIds);
            return {
                success: failedPayerIds.length === 0,
                message: dryRun
                    ? 'Dry run - agreement consistency check reported only'
                    : `Checked agreement children: ${processed} acted on`,
                processed,
                errors: failedPayerIds.length,
                durationMs: Date.now() - startedAt.getTime(),
                details: {
                    dryRun,
                    misalignedChildren: result.misalignedChildren.subscriptionIds,
                    orphanedChildren: result.orphanedChildren.subscriptionIds,
                    addonOnChild: result.addonOnChild.subscriptionIds,
                    duplicatedTouristVip: result.duplicatedTouristVip.subscriptionIds,
                    failedPayerIds
                }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Agreement consistency check failed', { error: message });
            return {
                success: false,
                message: `Agreement consistency check failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: {}
            };
        }
    }
};
