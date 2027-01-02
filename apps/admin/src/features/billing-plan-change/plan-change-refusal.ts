import type { TranslationKey } from '@repo/i18n';
import { readApiRefusal, translateRefusalReason } from '@/lib/errors';

type Translate = (key: TranslationKey, params?: Record<string, unknown>) => string;

const ROOT = 'admin-billing.subscriptionPlanChange';

/** The text of this screen for each reason it can explain. */
const REASON_TEXT: Readonly<Record<string, string>> = {
    PAYER_EMAIL_UNDECLARED: 'payerEmailUndeclared',
    PARTNER_PLAN_CHANGE_UNSUPPORTED: 'partnerUnsupported',
    KEEP_SELECTION_INVALID: 'keepSelectionInvalid',
    GRACE_PERIOD: 'gracePeriod',
    SUCCESSION_IN_PROGRESS: 'successionInProgress'
};

/**
 * Why the plan change was refused, in the panel's words. A reason this screen has no text for is
 * translated by the shared catalog, or falls back to the generic message.
 *
 * @param input.error - The value caught from the call
 * @param input.formatDate - Formats the date a refusal carries
 */
export function planChangeRefusalText(input: {
    readonly error: unknown;
    readonly t: Translate;
    readonly formatDate: (iso: string) => string;
}): string {
    const { error, t, formatDate } = input;
    const refusal = readApiRefusal(error);
    const detail = refusal?.details?.reason;
    const reason = refusal?.reason ?? (typeof detail === 'string' ? detail : null);
    if (reason === 'CHANGE_WINDOW_TOO_SHORT') {
        const from = refusal?.details?.availableFrom;
        return typeof from === 'string'
            ? t(`${ROOT}.windowTooShort` as TranslationKey, { date: formatDate(from) })
            : t(`${ROOT}.windowTooShortNoDate` as TranslationKey);
    }
    const key = reason ? REASON_TEXT[reason] : undefined;
    return key
        ? t(`${ROOT}.${key}` as TranslationKey)
        : translateRefusalReason({ error, t, fallback: t(`${ROOT}.error` as TranslationKey) });
}
