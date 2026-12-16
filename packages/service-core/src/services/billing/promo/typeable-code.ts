/**
 * HOS-3104: whether a person may type this promo code.
 *
 * A code with a `system_purpose` (today only `REFERRAL_REFEREE`) is applied by a
 * system flow that looks it up BY ID (the referral program's
 * `referee_promo_code_id`), never by its text. Every path that reads a code from
 * what a person typed (checkout, discount redemption, trial-extension
 * redemption) answers such a code exactly as a missing one,
 * `PROMO_CODE_NOT_FOUND`, so it cannot be discovered by guessing. Keep this the
 * ONE predicate those paths share.
 *
 * @param promo - The code row (only its system purpose is read)
 * @returns True when the code may be typed
 */
export function isTypeablePromoCode(promo: { readonly systemPurpose: string | null }): boolean {
    return promo.systemPurpose === null;
}
