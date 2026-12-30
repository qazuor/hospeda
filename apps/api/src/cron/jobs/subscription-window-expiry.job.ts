import { planCatalogModel } from '@repo/db';
import {
    activateCreditedPendingAddons,
    activateCreditedPendingAuthorizations,
    cancelAddonsAfterClosedCheckouts,
    expireAddonAuthorizationWindows,
    expireAddonInstances,
    expireAuthorizationWindows,
    sweepInheritedTouristVips
} from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { buildAddonWithdrawalPorts } from '../../routes/billing-addon/withdrawal-ports.js';
import { beforeCancelNotice } from '../../routes/billing-subscription/before-cancel-notice.js';
import { touristVipInheritance } from '../../routes/billing-subscription/tourist-vip-inheritance.js';
import { sendClaimLinkAfterActivation } from '../../services/agreement-offer/send-claim-link-after-activation.js';
import { getAnalyticsFactSink } from '../../utils/analytics/analytics-facts.js';
import { buildComplementPolicyPorts } from '../../utils/billing-complement-ports.js';
import {
    createScheduledChangeCollector,
    getSuccessionCloser,
    settleSuccessionAfterActivation
} from '../../utils/billing-succession-ports.js';
import { getClock } from '../../utils/clock.js';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices.js';
import { createApiListingInverse } from '../../utils/listing-publication/listing-inverse.js';
import { getPaymentProvider } from '../../utils/payment-provider.js';
import type { CronJobDefinition } from '../types.js';

/** HOS-1521 / HOS-1740: recover credited pending signups and addons (HOS-4526), expire windows, cancel addons a closed checkout left without a plan (HOS-4523), then sweep VIP inheritance every 15 minutes. */
export const subscriptionWindowExpiryJob: CronJobDefinition = {
    name: 'subscription-window-expiry',
    description:
        'Recover credited pending signups and expire authorization windows (HOS-1521, HOS-1740)',
    schedule: '7-59/15 * * * *',
    exclusive: true,
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        if (dryRun) {
            logger.info('Dry run mode - skipping authorization window expiry');
            return {
                success: true,
                message: 'Dry run - no authorization windows expired',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }

        let errors = 0;
        let rejected = false;
        let creditedPending = {
            candidates: 0,
            activated: 0,
            notActive: 0,
            skipped: 0,
            failed: 0,
            touristVipCancelled: 0
        };
        let summary = {
            abandoned: 0,
            activated: 0,
            cancelCalls: 0,
            noticePending: 0,
            skipped: 0,
            touristVipCancelled: 0,
            retainedReevaluated: 0,
            failed: 0
        };
        let vipSummary = { cancelled: 0, deferred: 0, skipped: 0 };
        let addonSummary = {
            examined: 0,
            activated: 0,
            abandoned: 0,
            deferred: 0,
            noticePending: 0,
            failed: 0
        };
        let addonInstanceSummary = { examined: 0, expired: 0, skipped: 0, failed: 0 };
        let creditedAddons = {
            candidates: 0,
            activated: 0,
            notActive: 0,
            skipped: 0,
            failed: 0
        };
        let closedCheckoutAddons = { examined: 0, cancelled: 0, failed: 0, providerFailures: 0 };
        const collector = createScheduledChangeCollector();
        const ports = {
            provider: getPaymentProvider(),
            clock: getClock().clock,
            beforeCancelNotice,
            touristVipInheritance,
            coverageNotices: getCoverageNotices(),
            billingFacts: getAnalyticsFactSink(),
            changeDirection: createPlanCatalogInverse({ reader: planCatalogModel }).changeDirection,
            complements: buildComplementPolicyPorts(),
            successionCloser: getSuccessionCloser(),
            successionSettler: settleSuccessionAfterActivation,
            scheduledChangeApplier: collector.applier,
            afterAgreementActivatedForCustomer: sendClaimLinkAfterActivation
        };
        try {
            creditedPending = await activateCreditedPendingAuthorizations(100, ports);
            await collector.finish();
            errors += creditedPending.failed;
        } catch (error) {
            collector.discard();
            rejected = true;
            errors++;
            logger.error('Credited pending authorization recovery failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        try {
            creditedAddons = await activateCreditedPendingAddons(100, ports);
            await collector.finish();
            errors += creditedAddons.failed;
        } catch (error) {
            collector.discard();
            rejected = true;
            errors++;
            logger.error('Credited pending addon recovery failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        try {
            summary = await expireAuthorizationWindows(100, ports);
            await collector.finish();
            errors += summary.failed;
        } catch (error) {
            collector.discard();
            rejected = true;
            errors++;
            logger.error('Authorization window expiry failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        try {
            addonSummary = await expireAddonAuthorizationWindows(100, {
                provider: getPaymentProvider(),
                clock: getClock().clock,
                beforeCancelNotice,
                coverageNotices: getCoverageNotices(),
                billingFacts: getAnalyticsFactSink(),
                ...buildComplementPolicyPorts()
            });
            errors += addonSummary.failed;
        } catch (error) {
            rejected = true;
            errors++;
            logger.error('Addon authorization window expiry failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        try {
            addonInstanceSummary = await expireAddonInstances(100, {
                clock: getClock().clock,
                coverageNotices: getCoverageNotices(),
                listing: createApiListingInverse().listing
            });
            errors += addonInstanceSummary.failed;
        } catch (error) {
            rejected = true;
            errors++;
            logger.error('Addon instance expiry failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        try {
            // After the window expiry above, so a checkout abandoned in this run is examined too.
            closedCheckoutAddons = await cancelAddonsAfterClosedCheckouts(
                100,
                buildAddonWithdrawalPorts()
            );
            errors += closedCheckoutAddons.failed;
        } catch (error) {
            rejected = true;
            errors++;
            logger.error('Cancelling the addons of closed plan checkouts failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        try {
            vipSummary = await sweepInheritedTouristVips(100, {
                provider: getPaymentProvider(),
                clock: getClock().clock,
                beforeCancelNotice,
                touristVipInheritance,
                coverageNotices: getCoverageNotices(),
                billingFacts: getAnalyticsFactSink()
            });
        } catch (error) {
            rejected = true;
            errors++;
            logger.error('Tourist VIP inheritance sweep failed', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
        const durationMs = Date.now() - startedAt.getTime();
        const processed =
            creditedPending.activated +
            creditedAddons.activated +
            summary.abandoned +
            summary.activated +
            addonSummary.activated +
            addonSummary.abandoned +
            addonInstanceSummary.expired +
            closedCheckoutAddons.cancelled;
        logger.info('Authorization window expiry completed', {
            ...summary,
            creditedPending,
            creditedAddons,
            addonSummary,
            addonInstanceSummary,
            closedCheckoutAddons,
            durationMs
        });
        return {
            success: !rejected,
            message: `Processed ${processed} authorization windows`,
            processed,
            errors,
            durationMs,
            details: {
                ...summary,
                creditedPending,
                creditedAddons,
                addonSummary,
                addonInstanceSummary,
                closedCheckoutAddons,
                ...vipSummary
            }
        };
    }
};
