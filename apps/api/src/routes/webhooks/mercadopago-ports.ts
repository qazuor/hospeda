import { planCatalogModel } from '@repo/db';
import type { ScheduledChangeApplier } from '@repo/service-core';
import {
    confirmedRefundsForNotice,
    createPaymentReconciliationMarkPayments,
    createPromoChargePolicy,
    createPromoExhaustion,
    createProviderNoticeMirrorDelegates,
    creditedPaymentsFromLedger,
    providerLinkCancellationSeen
} from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { sendClaimLinkAfterActivation } from '../../services/agreement-offer/send-claim-link-after-activation';
import { getAnalyticsFactSink } from '../../utils/analytics/analytics-facts';
import { buildChargebackDetection } from '../../utils/billing-chargeback-detection';
import { buildComplementPolicyPorts } from '../../utils/billing-complement-ports';
import {
    getSuccessionCloser,
    settleSuccessionAfterActivation
} from '../../utils/billing-succession-ports';
import { getClock } from '../../utils/clock';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices';
import {
    getMercadoPagoTrafficGovernor,
    mercadoPagoRateLimitDeferral
} from '../../utils/mp-traffic-governor';
import { getPaymentProvider } from '../../utils/payment-provider';
import { beforeCancelNotice } from '../billing-subscription/before-cancel-notice';
import { touristVipInheritance } from '../billing-subscription/tourist-vip-inheritance';

/**
 * Builds the real receiver ports, including the S32/S33 and S11 complement policy.
 * `coverageNotices` is the process-wide registry (HOS-1533), so the notices the
 * receiver's transitions emit after their commit reach the verticals listeners.
 * `touristVipInheritance` feeds S7's Tourist VIP clause (AC:B7:31).
 * `cancellationSeen` is the real annotator backed by `provider_link`
 * (AC:B4:11, HOS-1534): the handler's and S16's re-reads write
 * `cancelled_seen_at` when they see the preapproval `cancelled` and clear it
 * when a newer re-read sees it alive, which is what `canCharge` reads.
 *
 * HOS-1676 (AC:1676:6) registers, with the SAME provider, clock, notice and
 * listeners as every other port:
 * - `markPayments`: the ledger port the sweep cron also uses
 *   (`createPaymentReconciliationMarkPayments`), so a mark the receiver opens with
 *   a payment (the unknown handler's `PAGO_TARDIO_RECHAZADO`, a divergence of the
 *   closed-row delegate, our cancellation retry) hangs it instead of failing as
 *   "not registered". S5/S7, the credit and the receipt tombstone already
 *   defaulted to this same port, so their conduct does not change.
 * - `delegates`: `createProviderNoticeMirrorDelegates`, which registers the grid
 *   cells `CANCELLED_ON_GRACE` (branch 5, HOS-1561 H7) and `PROVIDER_PAUSE_IS_ARREARS` (B7.3, HOS-1559),
 *   `LIVE_PREAPPROVAL_ON_CLOSED_ROW` (H-7). The unknown preapproval is not a grid
 *   cell: the receiver itself hands it to `handleUnknownAuthorization`.
 * HOS-1589 (AC:B9b:4/5) registers the production promo counter and S30 ports.
 * `chargebacks` is the complete chargeback detection of the API (HOS-1631,
 * AC:B7:10): the receiver hands it to `recordChargeFact`, so a `charged_back`
 * charge notice runs S6 as well as opening the reason-17 mark.
 *
 * S18 is registered for the receiver and its cancellation delegates. S38 is
 * supplied per delivery so its post-commit effects belong to that delivery.
 * `RESUME_MIRROR`, `CANCELLED_ON_PAUSE` and `CANCELLED_WHILE_PENDING`
 * remain unregistered (H-1, H-14).
 */
export function buildMercadoPagoNoticePorts(input?: {
    readonly scheduledChangeApplier?: ScheduledChangeApplier;
}) {
    const provider = getPaymentProvider();
    const clock = getClock().clock;
    const coverageNotices = getCoverageNotices();
    const billingFacts = getAnalyticsFactSink();
    const markPayments = createPaymentReconciliationMarkPayments(clock);
    const planPolicy = createPlanCatalogInverse({ reader: planCatalogModel }).planPolicy;
    const changeDirection = createPlanCatalogInverse({ reader: planCatalogModel }).changeDirection;
    const complements = buildComplementPolicyPorts();
    const successionCloser = getSuccessionCloser();
    const rateLimitDeferral = mercadoPagoRateLimitDeferral({
        governor: getMercadoPagoTrafficGovernor()
    });
    return {
        provider,
        ...(rateLimitDeferral ? { rateLimitDeferral } : {}),
        clock,
        promoCharges: createPromoChargePolicy(),
        promoExhaustion: createPromoExhaustion({ provider, clock }),
        beforeCancelNotice,
        planPolicy,
        changeDirection,
        payments: creditedPaymentsFromLedger,
        coverageNotices,
        billingFacts,
        // AC:B7:31: S7, reached through the charge notice, cancels a paid Tourist VIP the plan grants again.
        touristVipInheritance,
        // HOS-3371: an activated agreement sends its unclaimed customer the claim link.
        afterAgreementActivatedForCustomer: sendClaimLinkAfterActivation,
        cancellationSeen: providerLinkCancellationSeen,
        markPayments,
        successionCloser,
        successionSettler: settleSuccessionAfterActivation,
        ...(input?.scheduledChangeApplier
            ? { scheduledChangeApplier: input.scheduledChangeApplier }
            : {}),
        // AC:B7:10: a `charged_back` charge notice runs S6 and opens reason 17.
        chargebacks: buildChargebackDetection({ markPayments }),
        confirmedRefunds: confirmedRefundsForNotice,
        complements,
        delegates: createProviderNoticeMirrorDelegates({
            provider,
            clock,
            beforeCancelNotice,
            planPolicy,
            changeDirection,
            payments: creditedPaymentsFromLedger,
            coverageNotices,
            markPayments,
            successionCloser,
            complements
        })
    };
}
