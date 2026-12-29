/** Pure URL, rejection, vertical, and date helpers for the signup checkout. */
import {
    type BillingCycle,
    isSelfServiceCardCheckout,
    PROVIDER_TRANSIENT_REJECTION_REASONS,
    SignupNoticeResponseSchema,
    type SignupRejectionCause,
    SignupRejectionCauseSchema,
    type StartSubscriptionRejectionReason,
    StartSubscriptionRequestSchema,
    type VerticalEnum
} from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { getPlanDisplayName } from '@/lib/billing/plan-name';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrlWithParams } from '@/lib/urls';

/**
 * Whether a payer email contains `+`, which Mercado Pago refuses (RP22, HOS-3021). It only
 * drives an inline warning, never a block: Mercado Pago may change this behaviour.
 */
export function payerEmailHasPlus({ value }: { readonly value: string }): boolean {
    return value.includes('+');
}

/**
 * The message key of an email refusal, with the «+» sentence only when the refused email
 * contains «+» (HOS-3021): under test credentials the same cause has other reasons, so the
 * neutral text stays for every other email.
 */
export function resolveEmailRefusalMessageKey({
    messageKey,
    email
}: {
    readonly messageKey: string;
    readonly email: string | null | undefined;
}): string {
    return messageKey === 'billing.checkout.signup.rejection.payerEmailNotAccepted' &&
        payerEmailHasPlus({ value: email ?? '' })
        ? 'billing.checkout.signup.rejection.payerEmailNotAcceptedPlus'
        : messageKey;
}

/**
 * Whether a refusal cause is one the payer fixes by typing another payer email (HOS-2728,
 * HOS-3021): the email was not accepted, or it belongs to an account of another country.
 */
export function isPayerEmailCause(cause: SignupRejectionCause | undefined): boolean {
    return cause === 'PAYER_EMAIL_NOT_ACCEPTED' || cause === 'PAYER_SITE_MISMATCH';
}

/** Validate and normalize the payer email using the API request contract. */
export function resolveDeclaredPayerEmail({
    value
}: {
    readonly value: unknown;
}): { readonly ok: true; readonly email: string } | { readonly ok: false } {
    const parsed = StartSubscriptionRequestSchema.shape.payerEmail.safeParse(value);
    return parsed.success ? { ok: true, email: parsed.data } : { ok: false };
}

/** Localized plan name for the checkout; falls back to the stored name when the notice has no slug. */
export function resolveSignupPlanName({
    plan,
    vertical,
    t
}: {
    readonly plan: Pick<SignupPlanSummary, 'name' | 'slug'>;
    /** Vertical of the plan; the tourist plan reads as "Turista VIP" (HOS-2752). */
    readonly vertical?: string | null;
    readonly t: (key: string, fallback?: string) => string;
}): string {
    if (!plan.slug) return plan.name;
    return getPlanDisplayName({ plan: { slug: plan.slug, name: plan.name }, vertical, t });
}

/** Trial state rendered before an explicit signup confirmation. */
export type SignupTrialNotice =
    | { readonly kind: 'RUNNING'; readonly daysLeft: number; readonly endsAt: string }
    | { readonly kind: 'UNKNOWN' };

/** Tourist VIP return consequence resolved before the signup confirmation. */
export type SignupTouristVipNotice =
    | { readonly kind: 'CANCELLED_ON_RETURN' }
    | { readonly kind: 'CANCELLED_ON_ACTIVATION'; readonly paidUntil: string | null }
    | { readonly kind: 'UNKNOWN' };

/**
 * The plan, amount and cycle of the selected billing option, shown on the
 * checkout before the redirect to Mercado Pago (HOS-1723, owner decision D-3).
 * Parsed from the signup notice's `plan` (`SignupNoticeResponseSchema`); a
 * notice without it resolves to `null` and the summary is omitted.
 */
export type SignupPlanSummary = {
    /** Stable plan slug; localizes the name through `billing.plan.<slug>.name`. Absent on notices from an API that predates it. */
    readonly slug?: string;
    /** Display name of the plan. */
    readonly name: string;
    /** Price of the option in minor units (centavos). */
    readonly amount: number;
    /** Only ARS is sold today. */
    readonly currency: 'ARS';
    /** Billing cycle of the option (monthly or annual). */
    readonly cycle: BillingCycle;
    /**
     * Live promo on the pending subscription of this option (HOS-2382). Its
     * `amount` is what the provider will charge, computed by the API.
     */
    readonly promo?: {
        readonly codes: readonly string[];
        /** Amount that will be charged, in minor units. */
        readonly amount: number;
        /** Charges the discount still covers; `null` when it lasts forever. */
        readonly chargesLeft: number | null;
        /** True when the referee discount of the referral program is one of the promos (HOS-3143). */
        readonly referral?: boolean;
        /**
         * What later charges cost, one step per point where a promo ends, computed by the
         * API (HOS-3143). The last step holds from then on. Absent from an older API.
         */
        readonly later?: readonly {
            readonly fromCharge: number;
            readonly amount: number;
        }[];
    };
};

/** Pending attempt returned by the signup notice for another billing option. */
export type SignupPendingAttempt = {
    readonly subscriptionId: string;
    readonly plan: SignupPlanSummary;
    readonly checkoutUrl: string | null;
    readonly authorizationWindowEndsAt: string;
    readonly takenBy?: 'SUCCESSOR_PENDING' | 'LIVE_PRINCIPAL';
};

/** Resolve only the optional pending attempt, tolerating legacy and unreadable notices. */
export function resolveSignupPendingAttempt({
    result
}: {
    readonly result: unknown;
}): SignupPendingAttempt | null {
    if (
        !result ||
        typeof result !== 'object' ||
        !('ok' in result) ||
        result.ok !== true ||
        !('data' in result)
    )
        return null;
    const data = result.data;
    const value =
        data && typeof data === 'object' && 'pendingAttempt' in data
            ? data.pendingAttempt
            : undefined;
    const parsed = SignupNoticeResponseSchema.shape.pendingAttempt.safeParse(value);
    return parsed.success &&
        (parsed.data === null ||
            parsed.data.checkoutUrl === null ||
            isDisplayableCheckoutUrl({ checkoutUrl: parsed.data.checkoutUrl }))
        ? parsed.data
        : null;
}

/** Resolve the selected plan and option amount, failing closed for unreadable notices. */
export function resolveSignupPlanSummary({
    result
}: {
    readonly result: unknown;
}): SignupPlanSummary | null {
    if (
        !result ||
        typeof result !== 'object' ||
        !('ok' in result) ||
        result.ok !== true ||
        !('data' in result)
    )
        return null;
    const plan =
        result.data && typeof result.data === 'object' && 'plan' in result.data
            ? result.data.plan
            : undefined;
    const parsed = SignupNoticeResponseSchema.shape.plan.safeParse(plan);
    return parsed.success ? parsed.data : null;
}

/** Resolve a protected signup notice, failing toward the conditional warning. */
export function resolveSignupTrialNotice({
    result
}: {
    readonly result: unknown;
}): SignupTrialNotice | null {
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
        return { kind: 'UNKNOWN' };
    }
    if (!('data' in result)) return { kind: 'UNKNOWN' };
    const parsed = SignupNoticeResponseSchema.safeParse(result.data);
    if (!parsed.success) return { kind: 'UNKNOWN' };
    if (parsed.data.trial.status === 'NOT_RUNNING') return null;
    return {
        kind: 'RUNNING',
        daysLeft: parsed.data.trial.daysLeft,
        endsAt: parsed.data.trial.endsAt
    };
}

/** Resolve the Tourist VIP warning, failing toward a visible notice when unreadable. */
export function resolveSignupTouristVipNotice({
    result
}: {
    readonly result: unknown;
}): SignupTouristVipNotice | null {
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
        return { kind: 'UNKNOWN' };
    }
    if (!('data' in result)) return { kind: 'UNKNOWN' };
    const parsed = SignupNoticeResponseSchema.safeParse(result.data);
    if (!parsed.success) return { kind: 'UNKNOWN' };
    if (parsed.data.touristVip.status === 'NOT_AFFECTED') return null;
    if (parsed.data.touristVip.status === 'CANCELLED_ON_ACTIVATION') {
        return { kind: 'CANCELLED_ON_ACTIVATION', paidUntil: parsed.data.touristVip.paidUntil };
    }
    return { kind: 'CANCELLED_ON_RETURN' };
}

/**
 * Whether to warn that something the user cancelled may still charge. Only a readable notice that
 * says so warns: a failed read has nothing to claim about Mercado Pago.
 */
export function resolveSignupUnconfirmedCharge({ result }: { readonly result: unknown }): boolean {
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
        return false;
    }
    if (!('data' in result)) return false;
    const parsed = SignupNoticeResponseSchema.safeParse(result.data);
    return parsed.success && parsed.data.unconfirmedCharge === true;
}

/** Whether a readable signup notice identifies a plan the public checkout does not sell (the team's). */
export function resolveSignupManualPaymentOnly({ result }: { readonly result: unknown }): boolean {
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
        return false;
    }
    if (!('data' in result)) return false;
    const parsed = SignupNoticeResponseSchema.safeParse(result.data);
    return (
        parsed.success &&
        !isSelfServiceCardCheckout({ paymentMethods: parsed.data.paymentMethods ?? ['CARD'] })
    );
}

/** Query parameter that identifies the billing option selected for signup. */
export const SIGNUP_CHECKOUT_OPTION_PARAM = 'opcion';

/** Resolve an option UUID from a URLSearchParams-like search value. */
export function parseSignupOptionId({ search }: { readonly search: string }): string | null {
    const value = new URLSearchParams(search).get(SIGNUP_CHECKOUT_OPTION_PARAM);
    return value &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
        ? value
        : null;
}

/** Build the localized direct checkout URL used by pricing links. */
export function buildSignupCheckoutHref({
    locale,
    billingOptionId
}: {
    readonly locale: SupportedLocale;
    readonly billingOptionId: string;
}): string {
    return buildUrlWithParams({
        locale,
        path: 'suscriptores/checkout',
        params: { [SIGNUP_CHECKOUT_OPTION_PARAM]: billingOptionId }
    });
}

/** Localized rejection description returned by {@link resolveSignupRejection}. */
export interface SignupRejection {
    readonly reason: StartSubscriptionRejectionReason | 'UNKNOWN';
    readonly messageKey: string;
    readonly retryable: boolean;
    readonly showPlansLink: boolean;
    /**
     * Why the provider refused (HOS-2728), present only on `PROVIDER_REJECTED`. The email case
     * sends the person back to the email field; any other refusal reads as a generic failure.
     */
    readonly cause?: SignupRejectionCause;
}

/** Message of a `PROVIDER_REJECTED` refusal for each cause the API may state (HOS-2728). */
const PROVIDER_REJECTION_MESSAGE_KEY: Record<SignupRejectionCause, string> = {
    PAYER_EMAIL_NOT_ACCEPTED: 'billing.checkout.signup.rejection.payerEmailNotAccepted',
    PAYER_SITE_MISMATCH: 'billing.checkout.signup.rejection.payerSiteMismatch',
    CREATION_FAILED: 'billing.checkout.signup.rejection.providerRejected'
};

/** The cause of a `PROVIDER_REJECTED` 422; an absent or unknown one reads as `CREATION_FAILED`. */
function readProviderRejectionCause(error: object): SignupRejectionCause {
    const details = 'details' in error ? error.details : undefined;
    const cause =
        details && typeof details === 'object' && 'cause' in details ? details.cause : undefined;
    const parsed = SignupRejectionCauseSchema.safeParse(cause);
    return parsed.success ? parsed.data : 'CREATION_FAILED';
}

const REJECTION_BY_REASON: Record<
    StartSubscriptionRejectionReason,
    Omit<SignupRejection, 'reason'>
> = {
    PLAN_NOT_FOR_SALE: {
        messageKey: 'billing.checkout.signup.rejection.planNotForSale',
        retryable: false,
        showPlansLink: true
    },
    PREVIOUS_ATTEMPT_CLOSING: {
        messageKey: 'billing.checkout.signup.rejection.previousAttemptClosing',
        retryable: true,
        showPlansLink: false
    },
    PREVIOUS_ATTEMPT_IN_PROGRESS: {
        messageKey: 'billing.checkout.signup.rejection.previousAttemptInProgress',
        retryable: true,
        showPlansLink: false
    },
    COMMITMENT_TAKEN: {
        messageKey: 'billing.checkout.signup.rejection.commitmentTaken',
        retryable: false,
        showPlansLink: false
    },
    TOURIST_VIP_INHERITED: {
        messageKey: 'billing.checkout.signup.rejection.touristVipInherited',
        retryable: false,
        showPlansLink: false
    },
    PLAN_ALREADY_GRANTED: {
        messageKey: 'billing.checkout.signup.rejection.planAlreadyGranted',
        retryable: false,
        showPlansLink: false
    },
    CREATION_NOT_APPLIED: {
        messageKey: 'billing.checkout.signup.rejection.generic',
        retryable: true,
        showPlansLink: false
    },
    PROVIDER_REJECTED: {
        messageKey: 'billing.checkout.signup.rejection.providerRejected',
        retryable: true,
        showPlansLink: false
    },
    PLAN_NOT_SELF_SERVICE: {
        messageKey: 'billing.checkout.signup.rejection.planNotSelfService',
        retryable: false,
        showPlansLink: false
    },
    PROVIDER_BUSY: {
        messageKey: 'billing.checkout.signup.rejection.providerBusy',
        retryable: true,
        showPlansLink: false
    },
    PROVIDER_UNAVAILABLE: {
        messageKey: 'billing.checkout.signup.rejection.providerUnavailable',
        retryable: true,
        showPlansLink: false
    },
    VERTICAL_IN_AGREEMENT: {
        messageKey: 'billing.agreements.errors.VERTICAL_IN_AGREEMENT',
        retryable: false,
        showPlansLink: false
    },
    AGREEMENT_TOURIST_VIP_REDUNDANT: {
        messageKey: 'billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT',
        retryable: false,
        showPlansLink: false
    }
};

const GENERIC_REJECTION: SignupRejection = {
    reason: 'UNKNOWN',
    messageKey: 'billing.checkout.signup.rejection.generic',
    retryable: true,
    showPlansLink: false
};

function isStartSubscriptionRejectionReason(
    value: unknown
): value is StartSubscriptionRejectionReason {
    return typeof value === 'string' && Object.hasOwn(REJECTION_BY_REASON, value);
}

/** Map only recognized reasons to user-facing keys; API prose never escapes. */
export function resolveSignupRejection({ error }: { readonly error?: unknown }): SignupRejection {
    // HOS-1968: the transient provider reasons are the only ones honoured on a 503.
    if (
        error &&
        typeof error === 'object' &&
        'status' in error &&
        error.status === 503 &&
        'reason' in error &&
        PROVIDER_TRANSIENT_REJECTION_REASONS.some((reason) => reason === error.reason)
    ) {
        const reason = error.reason as StartSubscriptionRejectionReason;
        return { reason, ...REJECTION_BY_REASON[reason] };
    }
    if (
        !error ||
        typeof error !== 'object' ||
        !('status' in error) ||
        typeof error.status !== 'number' ||
        error.status >= 500 ||
        !('reason' in error) ||
        !isStartSubscriptionRejectionReason(error.reason)
    ) {
        return GENERIC_REJECTION;
    }
    const reason = error.reason;
    if (reason === 'PROVIDER_REJECTED') {
        const cause = readProviderRejectionCause(error);
        return {
            reason,
            ...REJECTION_BY_REASON[reason],
            messageKey: PROVIDER_REJECTION_MESSAGE_KEY[cause],
            cause
        };
    }
    return { reason, ...REJECTION_BY_REASON[reason] };
}

/** Translation key for each API vertical, exhaustively mapped. */
export const SIGNUP_VERTICAL_LABEL_KEY: Record<VerticalEnum, string> = {
    accommodation: 'billing.checkout.signup.vertical.accommodation',
    venue: 'billing.checkout.signup.vertical.venue',
    experience: 'billing.checkout.signup.vertical.experience',
    tourist: 'billing.checkout.signup.vertical.tourist',
    partner: 'billing.checkout.signup.vertical.partner'
};

/** Translation key for each supported signup billing cycle. */
export const SIGNUP_CYCLE_LABEL_KEY: Record<BillingCycle, string> = {
    monthly: 'billing.checkout.signup.cycle.monthly',
    quarterly: 'billing.checkout.signup.cycle.quarterly',
    semiannual: 'billing.checkout.signup.cycle.semiannual',
    annual: 'billing.checkout.signup.cycle.annual'
};

/** Return true only for parseable HTTP(S) provider URLs. */
export function isDisplayableCheckoutUrl({
    checkoutUrl
}: {
    readonly checkoutUrl: string;
}): boolean {
    try {
        return ['https:', 'http:'].includes(new URL(checkoutUrl).protocol);
    } catch {
        return false;
    }
}

/** Format the authorization-window end in the market timezone. */
export function formatSignupWindowEnd({
    iso,
    locale
}: {
    readonly iso: string;
    readonly locale: SupportedLocale;
}): string {
    return formatDate({
        date: iso,
        locale,
        options: { dateStyle: 'long', timeStyle: 'short', timeZone: MARKET_TIMEZONE }
    });
}
