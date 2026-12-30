import { type Locale, pluralize, trans } from '@repo/i18n';
import type {
    ReferralProgressMailCopy,
    ReferralProgressMailCopyInput,
    ReferralProgressMailCopyResolver
} from '@repo/notifications';

function readCopy(locale: Locale, key: string): string {
    const value = trans[locale][`notifications.referralProgress.${key}`];
    if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
    return value;
}

function interpolate(value: string, replacements: Readonly<Record<string, string>>): string {
    return value.replace(/\{\{(referee|count)\}\}/g, (placeholder, name: string) => {
        const replacement = replacements[name];
        return replacement === undefined ? placeholder : replacement;
    });
}

function stringify(params: Record<string, unknown> | undefined): Record<string, string> {
    return Object.fromEntries(Object.entries(params ?? {}).map(([k, v]) => [k, String(v)]));
}

/** The copy key prefix of each progress step. */
const PREFIX: Readonly<Record<ReferralProgressMailCopyInput['kind'], string>> = {
    SIGNED_UP: 'signedUp',
    FIRST_PAYMENT: 'firstPayment',
    CAP_REACHED: 'capReached',
    MONTH_BANKED: 'monthBanked'
};

/** The copy key that says, in plain words, why a month was banked. */
const BANK_REASON_KEY: Readonly<
    Record<NonNullable<ReferralProgressMailCopyInput['bankReason']>, string>
> = {
    ANNUAL_PLAN: 'bankReasonAnnualPlan',
    SUBSCRIPTION_PAUSED: 'bankReasonSubscriptionPaused',
    PERMANENT_GRANT: 'bankReasonPermanentGrant',
    MANUAL_PAYMENT: 'bankReasonManualPayment',
    NO_SUBSCRIPTION: 'bankReasonNoSubscription',
    AGREEMENT_ONLY: 'bankReasonAgreementOnly',
    TRIAL_NOT_EXTENDABLE: 'bankReasonTrialNotExtendable',
    OTHER: 'bankReasonOther'
};

/**
 * Resolves a referral progress mail (HOS-3103) in one of its steps: the referee signed up, made
 * their first payment (the hold, in days, comes from the payload), or the referral reached the
 * referrer's annual cap (the cap, in months, comes from the payload), or the earned month was
 * banked (the reason is said in plain words, never as an internal code). No monetary amount is ever
 * written, and the referee appears only by the masked first name in the payload.
 *
 * @param input - Locale, step and the facts the copy names
 * @returns The localized subject, preview, heading, paragraphs and call to action
 */
export const resolveReferralProgressMailCopy: ReferralProgressMailCopyResolver = (
    input: ReferralProgressMailCopyInput
): ReferralProgressMailCopy => {
    const { locale } = input;
    const t = (key: string, params?: Record<string, unknown>) =>
        interpolate(readCopy(locale, key), {
            referee: input.refereeDisplayName,
            ...stringify(params)
        });
    const plural = (key: string, count: number) => pluralize({ t, key, count });
    const prefix = PREFIX[input.kind];
    const detail =
        input.kind === 'FIRST_PAYMENT'
            ? [plural('firstPaymentDetail', input.holdDays ?? 0)]
            : input.kind === 'CAP_REACHED'
              ? [plural('capReachedDetail', input.annualCapMonths ?? 0), t('capReachedLater')]
              : input.kind === 'MONTH_BANKED'
                ? [
                      plural('monthBankedDetail', input.months ?? 1),
                      t(BANK_REASON_KEY[input.bankReason ?? 'OTHER']),
                      t(
                          input.bankReason === 'AGREEMENT_ONLY'
                              ? 'monthBankedAgreementLater'
                              : 'monthBankedLater'
                      )
                  ]
                : [t('signedUpDetail')];
    const heading = t(`${prefix}Heading`);
    return {
        subject: t(`${prefix}Subject`),
        preview: heading,
        heading,
        paragraphs: [t(`${prefix}Intro`), ...detail, t('closing')],
        cta: t('cta')
    };
};
