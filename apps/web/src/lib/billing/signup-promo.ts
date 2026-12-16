/**
 * @file signup-promo.ts
 * @description Pure helpers for the optional promo-code field of the signup checkout (HOS-3104):
 * normalising what was typed and mapping the API refusals of a typed code to a message key.
 */

/**
 * Message key for each refusal the API gives to a code typed at checkout. API prose never
 * reaches the screen: only these closed reasons are shown, each as localized copy.
 */
export const SIGNUP_PROMO_REJECTION_KEY = {
    PROMO_CODE_NOT_FOUND: 'billing.checkout.signup.promoCode.errors.notFound',
    PROMO_CODE_NOT_FOR_VERTICAL: 'billing.checkout.signup.promoCode.errors.notForVertical',
    PROMO_CODE_NOT_AVAILABLE: 'billing.checkout.signup.promoCode.errors.notAvailable',
    PROMO_UNSUPPORTED_CURRENCY: 'billing.checkout.signup.promoCode.errors.unsupportedCurrency',
    PROMO_BELOW_PROVIDER_MINIMUM: 'billing.checkout.signup.promoCode.errors.belowProviderMinimum',
    PROMO_CODE_ALREADY_REDEEMED: 'billing.checkout.signup.promoCode.errors.alreadyRedeemed',
    PROMO_NOT_COMBINABLE: 'billing.checkout.signup.promoCode.errors.notCombinable'
} as const;

/** A refusal reason of a code typed at checkout. */
export type SignupPromoRejectionReason = keyof typeof SIGNUP_PROMO_REJECTION_KEY;

/**
 * Normalise a typed code the way the account redeem form does: no spaces, upper case.
 *
 * @param input.value - What the person typed.
 * @returns The code to send, or `undefined` when the field is empty (the key is then omitted).
 */
export function normalizeSignupPromoCode({
    value
}: {
    readonly value: string;
}): string | undefined {
    const code = value.toUpperCase().replace(/\s+/g, '');
    return code === '' ? undefined : code;
}

/**
 * Read the promo refusal out of a failed start. Returns null for any other failure, so those keep
 * their existing handling.
 *
 * @param input.error - The `error` of a failed API result.
 */
export function readSignupPromoRejection({
    error
}: {
    readonly error?: unknown;
}): { readonly reason: SignupPromoRejectionReason; readonly messageKey: string } | null {
    if (!error || typeof error !== 'object' || !('reason' in error)) return null;
    const reason = error.reason;
    if (typeof reason !== 'string' || !Object.hasOwn(SIGNUP_PROMO_REJECTION_KEY, reason)) {
        return null;
    }
    const known = reason as SignupPromoRejectionReason;
    return { reason: known, messageKey: SIGNUP_PROMO_REJECTION_KEY[known] };
}
