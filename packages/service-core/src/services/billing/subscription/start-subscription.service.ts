import type { Clock, VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    billingOptions,
    eq,
    getDb,
    type PendingAuthorizationRow,
    plans,
    planVersions,
    subscriptionModel
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type AuthorizeInput,
    actStartInstant,
    assertFreshForAct,
    confirmAuthorizationCreation,
    type PaymentProvider,
    PaymentProviderError,
    sanitizeApprovalUrl
} from '@repo/payments';
import { BILLING_CYCLE_MONTHS, type BillingCycle, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils';
import { assertVerticalNotInAgreement } from '../agreement/assert-vertical-not-in-agreement';
import { resolveAuthorizationTerms } from '../agreement/resolve-authorization-terms';
import { getCurrentBillingDeadlines } from '../deadlines/billing-deadlines.service';
import { buildProviderReason } from '../plan-display-name';
import { readAnchoredBillingOption } from '../read-anchored-billing-option';
import type {
    AgreementSuspensionNoticeContent,
    ArrearsSuspensionNoticeContent
} from './arrears-suspension-notice';
import { assertNoAgreementTouristLineForVipPlan } from './assert-no-agreement-tourist-line-for-vip-plan';
import { assertPlanNotAlreadyGranted } from './assert-plan-not-already-granted';
import { assertTouristVipPurchaseAllowed } from './assert-tourist-vip-purchase-allowed';
import { resolveAuthorizationAmount } from './authorization-amount';
import { buildAuthorizationReturnUrl } from './authorization-return-url';
import type { BeforeCancelNoticeKind } from './before-cancel-notice-kinds';
import type { TouristVipInheritancePort } from './cancel-inherited-tourist-vip.service';
import type { ChargebackSuspensionNoticeContent } from './chargeback-suspension-notice';
import { closeDeclinedAttempts } from './close-declined-attempts';
import {
    assertTypedCodeRedeemable,
    attachPromoToKeptPending,
    createPendingWithPromos,
    pendingCarriesCode
} from './create-pending-with-promos';
import { creationKeyWriteFailed } from './creation-key-write-error';
import {
    assertNewPaidSignupsOpen,
    type PaidSignupsFreezePort,
    platformPaidSignupsFreeze
} from './paid-signups-freeze';
import {
    assertPlanAcceptsPaymentMethod,
    assertSelfServiceCardCheckout,
    readPlanVersionPaymentMethods
} from './plan-payment-methods';
import { replacePendingAttempt } from './replace-pending-attempt.service';
import {
    appliedAuthorizationResult,
    previousAttemptInProgress,
    resolveLiveCommitmentReuse,
    storedCreationRefusal
} from './resolve-live-commitment';

export { assertNoAgreementTouristLineForVipPlan } from './assert-no-agreement-tourist-line-for-vip-plan';
export { assertTouristVipPurchaseAllowed } from './assert-tourist-vip-purchase-allowed';
export { closeDeclinedAttempts } from './close-declined-attempts';

const logger = createLogger('subscription-start');

/** The four settled outcomes of the notice required before a cancellation. */
export type BeforeCancelNoticeStatus =
    | 'SENT'
    | 'NO_RECIPIENT'
    | 'DELIVERY_EXHAUSTED'
    | 'NOT_YET_SENT';

/**
 * Enqueue and inspect the once-per-cancellation notice. The `kind` is mandatory and picks the
 * template: there is no default notice (HOS-1683), so every cancellation declares what it says.
 */
export interface BeforeCancelNotice {
    beforeCancel(input: {
        readonly subscriptionId: string;
        readonly userId: string;
        /** Which notice this cancellation sends; see `BEFORE_CANCEL_TEMPLATE_BY_KIND`. */
        readonly kind: BeforeCancelNoticeKind;
        /** The occurrence of the fact that decided the cancellation; defaults to the subscription id. */
        readonly occurrenceId?: string;
        /**
         * S6 notice facts: arrears (AC:B7:30) or chargeback (AC:B7:10),
         * including the tourist and one-time addon losses relevant to each kind. An
         * agreement payer carries one entry per line instead (HOS-3562).
         */
        readonly content?:
            | ArrearsSuspensionNoticeContent
            | ChargebackSuspensionNoticeContent
            | AgreementSuspensionNoticeContent;
    }): Promise<BeforeCancelNoticeStatus>;
}

export interface StartSubscriptionPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly planPolicy: VerticalsForBilling['planPolicy'];
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly touristVipInheritance: TouristVipInheritancePort;
    /** Defaults to platformPaidSignupsFreeze; tests inject a port to isolate the global row. */
    readonly paidSignupsFreeze?: PaidSignupsFreezePort;
}

export interface StartSubscriptionInput {
    readonly userId: string;
    readonly billingOptionId: string;
    readonly returnUrl: string;
    readonly payerEmail?: string;
    readonly paymentToken?: string;
    /** HOS-3104: a discount code typed at checkout, redeemed on the pending row. */
    readonly promoCode?: string;
}

export interface StartSubscriptionResult {
    readonly subscriptionId: string;
    readonly authorizationId: string;
    readonly checkoutUrl: string;
}

/** Shared guard for both the new signup and the later succession branch. */
export async function assertPlanForSale(input: {
    readonly planVersionId: string;
    readonly planPolicy: VerticalsForBilling['planPolicy'];
}): Promise<void> {
    const policy = await input.planPolicy({ planVersionId: input.planVersionId });
    if (!policy.current || !policy.sellable) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'This plan is no longer for sale',
            undefined,
            'PLAN_NOT_FOR_SALE'
        );
    }
}

/** The selected billing option and its plan identity for an S1 purchase. */
export type BillingChoice = {
    readonly id: string;
    readonly planVersionId: string;
    readonly vertical: string;
    readonly planId: string;
    readonly planName: string;
    readonly planSlug: string;
    /** Payment methods the plan version accepts (HOS-2196). */
    readonly paymentMethods: readonly string[];
    /** Whether the plan version inherits Tourist VIP (D26, AC-7.10). */
    readonly inheritsTouristVip: boolean;
    /** Label MercadoPago shows to the payer (HOS-1993); never the internal plan name. */
    readonly providerReason: string;
};

/** Reads the selected billing option and its plan identity for an S1 purchase. */
export async function readBillingChoice(input: {
    readonly billingOptionId: string;
}): Promise<BillingChoice> {
    const [choice] = await getDb()
        .select({
            id: billingOptions.id,
            planVersionId: billingOptions.planVersionId,
            vertical: planVersions.vertical,
            planId: plans.id,
            planName: plans.name,
            planSlug: plans.slug,
            paymentMethods: planVersions.paymentMethods,
            inheritsTouristVip: planVersions.inheritsTouristVip
        })
        .from(billingOptions)
        .innerJoin(planVersions, eq(planVersions.id, billingOptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(eq(billingOptions.id, input.billingOptionId))
        .limit(1);
    if (!choice) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Billing option not found');
    return {
        ...choice,
        providerReason: await buildProviderReason({
            vertical: choice.vertical,
            plan: { slug: choice.planSlug, name: choice.planName }
        })
    };
}

/** Builds the provider authorize input for an ordinary PRINCIPAL row (S1's own path). */
async function buildPrincipalAuthorizeInput(input: {
    readonly pending: PendingAuthorizationRow;
    readonly reason?: string;
    readonly returnUrl: string;
    readonly payerEmail?: string;
    readonly paymentToken?: string;
    readonly firstChargeAt?: string;
    readonly returnUrlBuilder?: (input: {
        readonly siteUrl: string;
        readonly subscriptionId: string;
    }) => string;
}): Promise<AuthorizeInput> {
    const { planVersionId, billingOptionId } = input.pending.subscription;
    if (!planVersionId || !billingOptionId)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Pending authorization has no plan anchor'
        );
    // HOS-2196: the plan declares whether a card is accepted; who may START one is the entry
    // point's call, so the creations sweep can still resolve a card attempt the team opened.
    assertPlanAcceptsPaymentMethod({
        paymentMethods: await readPlanVersionPaymentMethods({ planVersionId }),
        method: 'CARD'
    });
    const option = await readAnchoredBillingOption({
        subscription: { planVersionId, billingOptionId }
    });
    if (!option)
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Anchored billing option missing');
    const cadence = BILLING_CYCLE_MONTHS[option.cycle as BillingCycle];
    if (!cadence)
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Unsupported billing cycle');
    return {
        reference: input.pending.subscription.id,
        // HOS-3104: the list amount with the row's live promos composed in.
        amount: await resolveAuthorizationAmount({
            subscription: input.pending.subscription,
            option
        }),
        cadence: { everyMonths: cadence },
        reason: input.reason ?? '',
        returnUrl: (input.returnUrlBuilder ?? buildAuthorizationReturnUrl)({
            siteUrl: input.returnUrl,
            subscriptionId: input.pending.subscription.id
        }),
        payerEmail: input.payerEmail,
        paymentToken: input.paymentToken,
        firstChargeAt: input.firstChargeAt
    };
}

/**
 * Builds the provider authorize input for an agreement payer (`ACUERDO`): amount, currency,
 * cycle and reason come from the immutable version, never from a plan (HOS-2211 step 6).
 */
async function buildAgreementPayerAuthorizeInput(input: {
    readonly pending: PendingAuthorizationRow;
    readonly returnUrl: string;
    readonly payerEmail?: string;
    readonly paymentToken?: string;
    readonly firstChargeAt?: string;
    readonly returnUrlBuilder?: (input: {
        readonly siteUrl: string;
        readonly subscriptionId: string;
    }) => string;
}): Promise<AuthorizeInput> {
    const terms = await resolveAuthorizationTerms({
        subscriptionId: input.pending.subscription.id,
        tx: getDb()
    });
    return {
        reference: input.pending.subscription.id,
        amount: { amountMinor: terms.amountMinor, currency: terms.currency },
        cadence: { everyMonths: terms.cycleMonths },
        reason: terms.reason,
        // HOS-1979: `input.returnUrl` is the site origin; agreements pass `buildAgreementReturnUrl`
        // through the builder so the result screen carries no ids or token (step 7).
        returnUrl: (input.returnUrlBuilder ?? buildAuthorizationReturnUrl)({
            siteUrl: input.returnUrl,
            subscriptionId: input.pending.subscription.id
        }),
        payerEmail: input.payerEmail,
        paymentToken: input.paymentToken,
        firstChargeAt: input.firstChargeAt
    };
}

/** Routes the provider authorize input by the row's class. */
export function resolveProviderAuthorizeInput(input: {
    readonly pending: PendingAuthorizationRow;
    readonly reason?: string;
    readonly returnUrl: string;
    readonly payerEmail?: string;
    readonly paymentToken?: string;
    readonly firstChargeAt?: string;
    readonly returnUrlBuilder?: (input: {
        readonly siteUrl: string;
        readonly subscriptionId: string;
    }) => string;
}): Promise<AuthorizeInput> {
    return input.pending.subscription.class === 'ACUERDO'
        ? buildAgreementPayerAuthorizeInput(input)
        : buildPrincipalAuthorizeInput(input);
}

/** Provider phase, after the durable row/key transaction has committed. */
export async function authorizePendingSubscription(input: {
    readonly pending: PendingAuthorizationRow;
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly reason?: string;
    readonly returnUrl: string;
    readonly payerEmail?: string;
    readonly paymentToken?: string;
    readonly firstChargeAt?: string;
    readonly returnUrlBuilder?: (input: {
        readonly siteUrl: string;
        readonly subscriptionId: string;
    }) => string;
}): Promise<StartSubscriptionResult> {
    const { pending } = input;
    const sent = await resolveProviderAuthorizeInput(input);
    const act = { kind: 'decision' as const, startedAt: input.clock.now() };
    actStartInstant({ act });
    let created: Awaited<ReturnType<PaymentProvider['authorize']>>;
    try {
        created = await input.provider.authorize(sent);
    } catch (error) {
        if (error instanceof PaymentProviderError) {
            // HOS-1968: a throttle or outage is transient but a sustained one must still reach
            // Sentry (the route answers 503 instead of rethrowing). The logger only captures at
            // ERROR level, so both kinds log at error with `capture: true`.
            logger.error(
                error,
                error.transient
                    ? `Provider authorization creation deferred (subscription: ${pending.subscription.id}, kind: ${error.transient.kind})`
                    : `Provider authorization creation failed (subscription: ${pending.subscription.id})`,
                { capture: true }
            );
        }
        // A 429 is refused before processing, so (like a 4xx rejection) nothing exists at the
        // provider: complete the key so the person's retry mints a new one on this same row
        // instead of waiting out PREVIOUS_ATTEMPT_IN_PROGRESS. A 5xx or transport failure has an
        // UNKNOWN outcome and keeps the key open for the creations sweep to resolve.
        if (
            error instanceof PaymentProviderError &&
            error.capability === 'authorize' &&
            !input.paymentToken &&
            (error.code === 'REJECTED' || error.transient?.kind === 'RATE_LIMITED')
        ) {
            // HOS-2728: a measured refusal keeps its meaning; an earlier ambiguous one is kept.
            try {
                await subscriptionModel.recordCreationRejected({
                    idempotencyKey: pending.idempotencyKey,
                    subscriptionId: pending.subscription.id,
                    result: await storedCreationRefusal({
                        error,
                        pending,
                        payerEmail: input.payerEmail
                    }),
                    completedAt: input.clock.now()
                });
            } catch (writeError) {
                // The driver error carries the bound result, payer email included (HOS-2728).
                throw creationKeyWriteFailed({
                    operation: 'recordCreationRejected',
                    error: writeError
                });
            }
        }
        throw error;
    }
    const confirmation = await confirmAuthorizationCreation({
        provider: input.provider,
        authorizationId: created.authorizationId,
        sent
    });
    assertFreshForAct({ read: confirmation.read, act });
    const applied = confirmation.outcome === 'applied';
    const fields = applied ? [] : confirmation.unapplied.map(({ field }) => field);
    const checkoutUrl = applied ? sanitizeApprovalUrl(created).url : undefined;
    await subscriptionModel.recordAuthorizationResult({
        idempotencyKey: pending.idempotencyKey,
        subscriptionId: pending.subscription.id,
        provider: 'MERCADO_PAGO',
        providerId: created.authorizationId,
        result:
            applied && checkoutUrl
                ? appliedAuthorizationResult({
                      authorizationId: created.authorizationId,
                      checkoutUrl
                  })
                : { authorizationId: created.authorizationId, applied: false, fields },
        completedAt: input.clock.now()
    });
    if (!applied) {
        logger.error(
            {
                subscriptionId: pending.subscription.id,
                authorizationId: created.authorizationId,
                fields
            },
            'Created authorization differs from requested fields'
        );
        throw new ServiceError(
            ServiceErrorCode.PROVIDER_ERROR,
            'Created authorization differs from requested fields',
            undefined,
            'CREATION_NOT_APPLIED'
        );
    }
    if (!checkoutUrl)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Approval URL missing after confirmation'
        );
    return {
        subscriptionId: pending.subscription.id,
        authorizationId: created.authorizationId,
        checkoutUrl
    };
}

/**
 * S1: a new card subscription through the public checkout, durable lock committed before the
 * provider call. A plan that also accepts manual payment is the team's: `PLAN_NOT_SELF_SERVICE`.
 */
export async function startSubscription(
    input: StartSubscriptionInput,
    ports: StartSubscriptionPorts
): Promise<StartSubscriptionResult> {
    const choice = await readBillingChoice({ billingOptionId: input.billingOptionId });
    assertSelfServiceCardCheckout({ paymentMethods: choice.paymentMethods });
    return startCardSubscription({ input, choice, refuseGrantedPlan: true }, ports);
}

/**
 * S1 for a card subscription the TEAM opens for an account (Partner, action 6, HOS-2196): same
 * lock, commitment rules and provider call as the public checkout, minus the self-service
 * restriction. The plan must accept `CARD`. No first-charge date is sent (EX-38); the link is the
 * preapproval authorization, tied to the pending subscription while its window is open.
 */
export async function startTeamCardSubscription(
    input: StartSubscriptionInput,
    ports: StartSubscriptionPorts
): Promise<StartSubscriptionResult> {
    const choice = await readBillingChoice({ billingOptionId: input.billingOptionId });
    assertPlanAcceptsPaymentMethod({ paymentMethods: choice.paymentMethods, method: 'CARD' });
    return startCardSubscription({ input, choice, refuseGrantedPlan: false }, ports);
}

async function startCardSubscription(
    args: {
        readonly input: StartSubscriptionInput;
        readonly choice: BillingChoice;
        /** Public S1 only (HOS-2665); the team's card subscription (action 6) passes `false`. */
        readonly refuseGrantedPlan: boolean;
    },
    ports: StartSubscriptionPorts
): Promise<StartSubscriptionResult> {
    const { input, choice } = args;
    await assertPlanForSale({ planVersionId: choice.planVersionId, planPolicy: ports.planPolicy });
    await assertTouristVipPurchaseAllowed({
        vertical: choice.vertical,
        userId: input.userId,
        touristVipInheritance: ports.touristVipInheritance
    });
    // D26 / AC-7.10: a VIP-inheriting plan cannot be bought next to a live agreement tourist child.
    await assertNoAgreementTouristLineForVipPlan({
        userId: input.userId,
        inheritsTouristVip: choice.inheritsTouristVip
    });
    if (args.refuseGrantedPlan) await assertPlanNotAlreadyGranted({ userId: input.userId, choice });

    // HOS-1749: refuse before declined-attempt cleanup, commitment or provider calls.
    await assertNewPaidSignupsOpen({
        freeze: ports.paidSignupsFreeze ?? platformPaidSignupsFreeze
    });

    // AC-7.6: before any cleanup and before the reuse decision, which would answer COMMITMENT_TAKEN.
    await assertVerticalNotInAgreement({ userId: input.userId, vertical: choice.vertical });

    await closeDeclinedAttempts({ userId: input.userId, verticals: [choice.vertical] }, ports);
    const promoCode = input.promoCode?.trim() || undefined;
    // HOS-3104: a code that can never be redeemed is refused before any attempt is touched.
    if (promoCode)
        await assertTypedCodeRedeemable({
            userId: input.userId,
            code: promoCode,
            vertical: choice.vertical,
            now: ports.clock.now()
        });

    // AC:B3:6 — the live commitment decides first. If it is a reusable pending
    // row, S1 answers with what is stored; otherwise it is the same 409 as
    // before. No lock, no wait: the reuse is a consequence of the row and the
    // partial unique index.
    const existing = await subscriptionModel.findLiveCommitment({
        userId: input.userId,
        vertical: choice.vertical
    });
    if (existing) {
        const resolution = await resolveLiveCommitmentReuse({
            commitment: existing,
            billingOptionId: choice.id,
            clock: ports.clock,
            payerEmail: input.payerEmail
        });
        // HOS-3104: a reused link was created without a code typed now; replace it instead.
        if (
            resolution.kind === 'REUSE' &&
            (!promoCode ||
                (await pendingCarriesCode({
                    subscriptionId: existing.subscription.id,
                    code: promoCode
                })))
        )
            return resolution.result;
        const attachTyped = (dryRun: boolean) =>
            promoCode
                ? attachPromoToKeptPending({
                      subscription: existing.subscription,
                      promoCode,
                      now: ports.clock.now(),
                      dryRun
                  })
                : Promise.resolve();
        if (resolution.kind === 'RECREATE') {
            // HOS-3104: attach first (judged with the row's promos), so a refused code leaves no fresh key behind.
            await attachTyped(false);
            const minted = await subscriptionModel.mintKeyAfterRejectedCreation({
                subscriptionId: existing.subscription.id,
                rejectedKey: resolution.rejectedKey,
                declaredPayerEmail: input.payerEmail,
                createdAt: ports.clock.now()
            });
            if (!minted) throw previousAttemptInProgress();
            return authorizePendingSubscription({
                pending: { subscription: existing.subscription, idempotencyKey: minted.key },
                provider: ports.provider,
                clock: ports.clock,
                reason: choice.providerReason,
                returnUrl: input.returnUrl,
                payerEmail: input.payerEmail,
                paymentToken: input.paymentToken
            });
        }
        // HOS-3104 review L1: a code the replacement would refuse is refused before the live preapproval is cancelled.
        await attachTyped(true);
        await replacePendingAttempt({ commitment: existing, userId: input.userId }, ports);
    }

    const deadlines = await getCurrentBillingDeadlines();
    const authorizationWindowEndsAt = new Date(
        ports.clock.now().getTime() + deadlines.values['10'].cardHours * 60 * 60 * 1000
    );
    let pending: PendingAuthorizationRow;
    try {
        pending = await createPendingWithPromos({
            create: {
                userId: input.userId,
                vertical: choice.vertical,
                planVersionId: choice.planVersionId,
                billingOptionId: choice.id,
                declaredPayerEmail: input.payerEmail,
                authorizationWindowDeadlineVersion: deadlines.version,
                authorizationWindowEndsAt
            },
            inheritsTouristVip: choice.inheritsTouristVip,
            promoCode,
            now: ports.clock.now()
        });
    } catch (error) {
        // The loser of a simultaneous race hits the partial unique index, not a
        // pre-check: read the commitment the winner just committed and resolve
        // it the same way (reuse, or PREVIOUS_ATTEMPT_IN_PROGRESS while it is in flight).
        const cause = extractPostgresErrorCause(error);
        if (cause?.code !== '23505' || cause.constraint !== 'uq_subscription_commitment_origin')
            throw error;
        const raced = await subscriptionModel.findLiveCommitment({
            userId: input.userId,
            vertical: choice.vertical
        });
        if (!raced) throw error;
        const resolution = await resolveLiveCommitmentReuse({
            commitment: raced,
            billingOptionId: choice.id,
            clock: ports.clock,
            payerEmail: input.payerEmail
        });
        if (resolution.kind === 'REPLACE') throw previousAttemptInProgress();
        if (resolution.kind === 'RECREATE') throw previousAttemptInProgress();
        return resolution.result;
    }
    return authorizePendingSubscription({
        pending,
        provider: ports.provider,
        clock: ports.clock,
        reason: choice.providerReason,
        returnUrl: input.returnUrl,
        payerEmail: input.payerEmail,
        paymentToken: input.paymentToken
    });
}
