/**
 * The customer copy of the refusals an agreement causes (HOS-3461). Every surface that maps a
 * server reason asks here, so none of them falls back to «something went wrong».
 *
 * @module lib/billing/agreement-refusal
 */

const AGREEMENT_REFUSAL_KEYS: Readonly<Record<string, string>> = {
    VERTICAL_IN_AGREEMENT: 'billing.agreements.errors.VERTICAL_IN_AGREEMENT',
    AGREEMENT_MANAGED: 'billing.agreements.errors.AGREEMENT_MANAGED',
    AGREEMENT_ADDONS_NOT_AVAILABLE: 'billing.agreements.errors.AGREEMENT_ADDONS_NOT_AVAILABLE',
    AGREEMENT_CHILD_ACT_ON_PAYER: 'billing.agreements.errors.AGREEMENT_CHILD_ACT_ON_PAYER',
    AGREEMENT_PAUSE_NOT_AVAILABLE: 'billing.agreements.errors.AGREEMENT_PAUSE_NOT_AVAILABLE',
    AGREEMENT_TOURIST_VIP_REDUNDANT: 'billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT'
};

/** The translation key of an agreement refusal reason, or `null` for any other reason. */
export function agreementRefusalKey({ reason }: { readonly reason: unknown }): string | null {
    return typeof reason === 'string' && Object.hasOwn(AGREEMENT_REFUSAL_KEYS, reason)
        ? (AGREEMENT_REFUSAL_KEYS[reason] as string)
        : null;
}

const OFFER_RESPONSE_KEYS: Readonly<Record<string, string>> = {
    AGREEMENT_VERSION_NOT_OFFERED: 'billing.agreements.errors.AGREEMENT_VERSION_NOT_OFFERED',
    PREVIOUS_ATTEMPT_IN_PROGRESS: 'billing.agreements.errors.PREVIOUS_ATTEMPT_IN_PROGRESS',
    AGREEMENT_PAYMENT_UNRESOLVED: 'billing.agreements.errors.AGREEMENT_PAYMENT_UNRESOLVED',
    AGREEMENT_PAYER_AUTHORIZING: 'billing.agreements.errors.AGREEMENT_PAYER_AUTHORIZING',
    AGREEMENT_OFFER_EXPIRED: 'common.apiError.AGREEMENT_OFFER_EXPIRED',
    AGREEMENT_RESPONSE_CONFLICT: 'common.apiError.AGREEMENT_RESPONSE_CONFLICT',
    AGREEMENT_RESPONSE_CLOSING: 'common.apiError.AGREEMENT_RESPONSE_CLOSING'
};

/**
 * The translation key for a failed answer to an offer: adjust, interest or go on without it. Not
 * the authorization map: an unknown reason there speaks of starting a subscription.
 */
export function agreementResponseErrorKey({
    status,
    reason
}: {
    readonly status: number;
    readonly reason?: string;
}): string {
    if (reason !== undefined && Object.hasOwn(OFFER_RESPONSE_KEYS, reason))
        return OFFER_RESPONSE_KEYS[reason] as string;
    return status === 404
        ? 'billing.agreements.errors.AGREEMENT_NOT_LIVE'
        : 'billing.agreements.response.error';
}

/**
 * The explanation for a refusal that says the offer itself is over (gone, withdrawn or expired),
 * or `null` when the offer may still be answered.
 */
export function agreementOfferGoneKey({
    status,
    reason
}: {
    readonly status: number;
    readonly reason?: string;
}): string | null {
    if (reason === 'AGREEMENT_OFFER_EXPIRED') return 'billing.agreements.card.OFFER_EXPIRED';
    if (reason === 'AGREEMENT_VERSION_NOT_OFFERED')
        return 'billing.agreements.errors.AGREEMENT_VERSION_NOT_OFFERED';
    return status === 404 && reason === undefined
        ? 'billing.agreements.errors.AGREEMENT_NOT_LIVE'
        : null;
}
