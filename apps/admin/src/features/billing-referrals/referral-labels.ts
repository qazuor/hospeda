import type { TranslationKey } from '@repo/i18n';
import { REFERRAL_ADMIN_REJECTIONS } from '@repo/schemas';

/** Translator over raw string keys, as the admin screens use. */
export type ReferralTranslator = (key: TranslationKey) => string;

/**
 * Resolves the label of a typed API rejection reason, falling back to the generic
 * error label for anything outside the closed referral admin list.
 * @param input.reason - The `error.reason` the API answered with.
 * @param input.t - The translator.
 */
export function referralRejectionLabel({
    reason,
    t
}: {
    readonly reason: unknown;
    readonly t: ReferralTranslator;
}): string {
    if (
        typeof reason === 'string' &&
        (REFERRAL_ADMIN_REJECTIONS as readonly string[]).includes(reason)
    ) {
        return t(`admin-billing.referrals.rejections.${reason}` as TranslationKey);
    }
    return t('admin-billing.referrals.toasts.error' as TranslationKey);
}
