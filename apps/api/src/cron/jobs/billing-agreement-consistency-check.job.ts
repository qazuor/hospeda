import { runAgreementConsistencyCheck } from '@repo/service-core';
import { beforeCancelNotice } from '../../routes/billing-subscription/before-cancel-notice.js';
import { getClock } from '../../utils/clock.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import { readListingsInVertical } from '../../utils/listing-publication/listings-in-vertical-reader.js';
import { getPaymentProvider } from '../../utils/payment-provider.js';
import type { CronJobDefinition } from '../types.js';

/**
 * HOS-3601 (A2.64): the hourly agreement consistency check. It compares every agreement child
 * with its payer, closes children left behind by an ended payer, marks add-ons on agreement
 * verticals and settles stale `APPLYING` price decreases (HOS-3384). Exclusive because that last
 * check reads Mercado Pago. It wires the real listing reader (check (b) fails loudly without it)
 * and the real coverage notices, so a closed child still reaches the coverage listeners.
 */
export const billingAgreementConsistencyCheckJob: CronJobDefinition = {
    name: 'billing-agreement-consistency-check',
    description:
        'Compare agreement children with their payer, promote or mark stale APPLYING versions, and mark add-ons on agreement verticals (HOS-2211).',
    schedule: '38 * * * *',
    exclusive: true,
    enabled: true,
    timeoutMs: 120_000,
    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal } = ctx;
        try {
            const result = await runAgreementConsistencyCheck(
                {
                    now: getClock().clock.now(),
                    dryRun,
                    signal
                },
                {
                    providerReads: { provider: getPaymentProvider(), clock: getClock().clock },
                    listingsInVertical: readListingsInVertical,
                    coverageNotices: getCoverageNotices(),
                    offerExit: {
                        provider: getPaymentProvider(),
                        clock: getClock().clock,
                        beforeCancelNotice,
                        coverageNotices: getCoverageNotices()
                    }
                }
            );
            const checks = [
                result.misalignedChildren,
                result.orphanedChildren,
                result.addonOnChild,
                result.duplicatedTouristVip,
                result.staleApplyingVersions
            ];
            const processed = checks.reduce((sum, check) => sum + check.subscriptionIds.length, 0);
            const failedPayerIds = checks.flatMap((check) => check.failedPayerIds);
            const expiredOffers = result.offerExpiry?.agreementIds ?? [];
            const failedOffers = result.offerExpiry?.failedAgreementIds ?? [];
            return {
                success: failedPayerIds.length === 0 && failedOffers.length === 0,
                message: dryRun
                    ? 'Dry run - agreement consistency check reported only'
                    : `Checked agreements: ${processed} acted on, ${expiredOffers.length} offers expired`,
                processed: processed + expiredOffers.length,
                errors: failedPayerIds.length + failedOffers.length,
                durationMs: Date.now() - startedAt.getTime(),
                details: {
                    dryRun,
                    misalignedChildren: result.misalignedChildren.subscriptionIds,
                    orphanedChildren: result.orphanedChildren.subscriptionIds,
                    addonOnChild: result.addonOnChild.subscriptionIds,
                    duplicatedTouristVip: result.duplicatedTouristVip.subscriptionIds,
                    staleApplyingVersions: result.staleApplyingVersions.subscriptionIds,
                    failedPayerIds,
                    expiredOffers,
                    failedOffers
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
