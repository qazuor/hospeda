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
