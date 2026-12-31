/** Shared catalog and result handling for account and pricing plan-change offers. */
import {
    type PricingSituationVertical,
    PublicPlanCatalogResponseSchema,
    SubscriptionPlanChangeResponseSchema
} from '@repo/schemas';
import { z } from 'zod';
import { apiClient } from '@/lib/api/client';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import type { ApiResult } from '@/lib/api/types';
import {
    buildPlanChangeOfferView,
    type PlanChangeOfferView,
    type PlanChangeOption
} from '@/lib/billing/plan-change-cards';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';
import { getIntlLocale } from '@/lib/pricing-plans';

const KEEP_SELECTION_INVALID = 'KEEP_SELECTION_INVALID';

/** One purchasable option rendered by the account offer: a plan at one billing period. */
export type PlanChangeChoice = PlanChangeOption;

/** Resolve the owner's active principal row for one pricing vertical. */
export async function findActiveSubscriptionId({
    vertical
}: {
    readonly vertical: PricingSituationVertical;
}): Promise<string | null> {
    const mine = await billingSubscriptionApi.listMine({});
    if (!mine.ok) return null;
    return (
        mine.data.subscriptions.find((row) => row.vertical === vertical && row.status === 'ACTIVE')
            ?.id ?? null
    );
}

/** Plan cards for the account offer plus the payer email already declared on the subscription. */
export interface PlanChangeChoices {
    /** One card per plan with its price per period and what it includes (HOS-2713). */
    readonly view: PlanChangeOfferView;
    /** What the payer declared on the current subscription; prefills the form (HOS-2218). */
    readonly declaredPayerEmail: string;
    /** `true` when `declaredPayerEmail` is the remembered email, not the subscription's own (HOS-2616). */
    readonly payerEmailRemembered: boolean;
}

/**
 * The email remembered from the account's last approved charge (HOS-2616); `''` when none.
 * Declared, never confirmed. Used only when the subscription itself declared none.
 */
async function loadRememberedPayerEmail(): Promise<string> {
    try {
        const remembered = await billingSubscriptionApi.readRememberedPayerEmail();
        return remembered.ok ? (remembered.data.rememberedPayerEmail ?? '') : '';
    } catch {
        // A convenience read: the form simply stays empty.
        return '';
    }
}

/** The payer email a plan-change form starts with, and whether it is the remembered one. */
export interface PayerEmailPrefill {
    readonly email: string;
    /** `true` when the subscription declared none and the field fell back to the remembered email. */
    readonly remembered: boolean;
}

/**
 * Resolve the plan-change form's starting email from the declared one of the subscription
 * (HOS-2218), falling back to the remembered one (HOS-2616). Both are declarations, never a
 * confirmed identity; `email` is `''` when none is known.
 */
async function resolvePayerEmailPrefill({
    declared
}: {
    readonly declared: string;
}): Promise<PayerEmailPrefill> {
    if (declared) return { email: declared, remembered: false };
    const remembered = await loadRememberedPayerEmail();
    return { email: remembered, remembered: remembered !== '' };
}

/**
 * Read the email the payer declared on one owned subscription, to prefill the plan-change
 * form (HOS-2218), or the remembered one when it declared none.
 */
export async function loadPayerEmailPrefill({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<PayerEmailPrefill> {
    const current = await billingSubscriptionApi.read({ subscriptionId });
    return resolvePayerEmailPrefill({
        declared: current.ok ? (current.data.declaredPayerEmail ?? '') : ''
    });
}

/** The prefill email alone; `''` when none is known. */
export async function loadDeclaredPayerEmail({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<string> {
    return (await loadPayerEmailPrefill({ subscriptionId })).email;
}

/** Validate a declared payer email before sending it; `null` when it is not an email. */
export function parsePayerEmail({ value }: { readonly value: string }): string | null {
    const parsed = z.string().trim().email().max(255).safeParse(value);
    return parsed.success ? parsed.data : null;
}

/** Read the pricing catalog and the anchored option; the current option stays in, flagged. */
export async function loadPlanChangeChoices({
    subscriptionId,
    vertical,
    locale
}: {
    readonly subscriptionId: string;
    readonly vertical: PricingSituationVertical;
    readonly locale: SupportedLocale;
}): Promise<PlanChangeChoices | null> {
    const [catalog, current] = await Promise.all([
        apiClient.get<unknown>({ path: '/api/v1/public/plan-catalog', params: { vertical } }),
        billingSubscriptionApi.read({ subscriptionId })
    ]);
    if (!catalog.ok || !current.ok || current.data.status !== 'ACTIVE') return null;
    const parsed = PublicPlanCatalogResponseSchema.safeParse(catalog.data);
    if (!parsed.success || parsed.data.vertical !== vertical) return null;
    const { t } = createTranslations(locale);
    const view = buildPlanChangeOfferView({
        catalog: parsed.data,
        currentBillingOptionId: current.data.billingOptionId,
        locale,
        intlLocale: getIntlLocale(locale),
        t
    });
    const prefill = await resolvePayerEmailPrefill({
        declared: current.data.declaredPayerEmail ?? ''
    });
    return {
        view,
        declaredPayerEmail: prefill.email,
        payerEmailRemembered: prefill.remembered
    };
}

/** The checkout of a change from a common plan to one for complexes or hotels (HOS-55). */
export interface CommonPlanCheckout {
    /** The new subscription, waiting for its authorization. */
    readonly successorId: string;
    readonly checkoutUrl: string;
    /** The instant the server asked Mercado Pago to charge first. */
    readonly firstChargeAt: string;
    /** Days of the new plan the unused part of the current one pays for. */
    readonly creditDays: number;
}

/** Localized response after a protected plan-change request. */
export type PlanChangeResult =
    | { readonly kind: 'redirect'; readonly checkoutUrl: string }
    /** HOS-55: shown to the owner before leaving; nothing redirects on its own. */
    | { readonly kind: 'commonPlanCheckout'; readonly checkout: CommonPlanCheckout }
    | {
          readonly kind: 'message';
          readonly message: string;
          /** The change (or taking it back) was saved, so what the page shows is out of date. */
          readonly applied: boolean;
          /** HOS-55: the choice of units no longer holds; read the list again. */
          readonly invalidSelection?: true;
          /** The server refused it because what the page shows is no longer true (409). */
          readonly conflict?: true;
      };

/** Submit a selected option and resolve the server's outcome without inferring direction. */
export async function submitPlanChange({
    subscriptionId,
    billingOptionId,
    payerEmail,
    keepSelection,
    expectQueuedChange,
    locale
}: {
    readonly subscriptionId: string;
    readonly billingOptionId: string;
    /** The payer email declared in the form (HOS-2218). */
    readonly payerEmail: string;
    /**
     * HOS-55: the units to keep, sent on every attempt. `{}` means none was chosen and clears a
     * stored choice.
     */
    readonly keepSelection: Readonly<Record<string, readonly string[]>>;
    /** Only save the choice on the downgrade queued for this date. */
    readonly expectQueuedChange?: { readonly effectiveAt: string };
    readonly locale: SupportedLocale;
}): Promise<PlanChangeResult> {
    const { t } = createTranslations(locale);
    try {
        const response = await billingSubscriptionApi.requestPlanChange({
            subscriptionId,
            billingOptionId,
            payerEmail,
            keepSelection,
            expectQueuedChange
        });
        if (!response.ok)
            return {
                kind: 'message',
                message: planChangeErrorMessage({ result: response, locale }),
                applied: false,
                ...(response.error.code === KEEP_SELECTION_INVALID
                    ? { invalidSelection: true as const }
                    : {}),
                ...(response.error.status === 409 ? { conflict: true as const } : {})
            };
        const parsed = SubscriptionPlanChangeResponseSchema.safeParse(response.data);
        if (!parsed.success)
            return {
                kind: 'message',
                message: t('account.subscription.mine.planChange.error'),
                applied: false
            };
        if (parsed.data.outcome === 'SUCCESSION' && parsed.data.fromCommonPlan) {
            const {
                subscriptionId: successorId,
                checkoutUrl,
                firstChargeAt,
                creditDays
            } = parsed.data;
            return {
                kind: 'commonPlanCheckout',
                checkout: { successorId, checkoutUrl, firstChargeAt, creditDays }
            };
        }
        if (parsed.data.outcome === 'SUCCESSION')
            return { kind: 'redirect', checkoutUrl: parsed.data.checkoutUrl };
        if (parsed.data.outcome === 'REGRET')
            return {
                kind: 'message',
                message: t('account.subscription.mine.planChange.regret'),
                applied: true
            };
        const date = formatNoticeInstant({ iso: parsed.data.effectiveAt, locale });
        return {
            kind: 'message',
            message: date
                ? t('account.subscription.mine.planChange.downgrade', undefined, { date })
                : t('account.subscription.mine.planChange.error'),
            applied: true
        };
    } catch {
        return {
            kind: 'message',
            message: t('account.subscription.mine.planChange.error'),
            applied: false
        };
    }
}

/** Translate a structured conflict or validation reason without exposing server text. */
export function planChangeErrorMessage({
    result,
    locale
}: {
    readonly result: Extract<ApiResult<unknown>, { readonly ok: false }>;
    readonly locale: SupportedLocale;
}): string {
    const { t } = createTranslations(locale);
    if (
        result.error.status === 502 &&
        result.error.code === 'PROVIDER_ERROR' &&
        (result.error.reason === 'CREATION_NOT_APPLIED' ||
            (result.error.details &&
                typeof result.error.details === 'object' &&
                'reason' in result.error.details &&
                result.error.details.reason === 'CREATION_NOT_APPLIED'))
    )
        return t('account.subscription.mine.planChange.reason.providerNotApplied');
    if (result.error.status !== 409 && result.error.status !== 422)
        return t('account.subscription.mine.planChange.error');
    if (result.error.code === KEEP_SELECTION_INVALID)
        return t('account.subscription.mine.planChange.reason.keepSelection');
    const details = result.error.details;
    const reason =
        details && typeof details === 'object' && 'reason' in details ? details.reason : null;
    if (
        reason === 'CHANGE_WINDOW_TOO_SHORT' &&
        details &&
        typeof details === 'object' &&
        'availableFrom' in details &&
        typeof details.availableFrom === 'string'
    ) {
        const date = formatNoticeInstant({ iso: details.availableFrom, locale });
        if (date)
            return t('account.subscription.mine.planChange.reason.windowDate', undefined, {
                date
            });
    }
    const key =
        reason === 'SCHEDULED_CHANGE_GONE'
            ? 'scheduledGone'
            : reason === 'SUCCESSION_IN_PROGRESS'
              ? 'succession'
              : reason === 'LAST_CHARGE_NOT_ENTERED' || reason === 'PREAPPROVAL_NOT_AUTHORIZED'
                ? 'lastCharge'
                : reason === 'GRACE_PERIOD'
                  ? 'grace'
                  : reason === 'CYCLE_END_PENDING'
                    ? 'cycleEndPending'
                    : reason === 'CHANGE_WINDOW_TOO_SHORT' ||
                        reason === 'SUCCESSION_WINDOW_TOO_SHORT'
                      ? 'window'
                      : reason === 'NO_CHANGE'
                        ? 'same'
                        : reason === 'PAYER_EMAIL_UNDECLARED'
                          ? 'payerEmail'
                          : reason === 'SCHEDULED_CHANGE_EXISTS' ||
                              reason === 'MIGRATION_CHANGE_QUEUED'
                            ? 'scheduled'
                            : reason === 'SCHEDULED_CHANGE_DUE'
                              ? 'scheduledDue'
                              : 'other';
    return t(`account.subscription.mine.planChange.reason.${key}`);
}
