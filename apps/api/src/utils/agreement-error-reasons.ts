/**
 * The agreement error reasons whose `error.details` travel outside debug mode (HOS-2211 minor 6).
 *
 * `handleRouteError` (`utils/response-helpers.ts`) publishes `error.details` only for the codes
 * in `PUBLIC_DETAILS_ERROR_CODES` and for a closed list of named reasons — including these, so
 * the details the spec promises (`details.cause`, `details.blocking`, `details.payerSubscriptionId`,
 * `details.existingAgreementId`, `details.allowedModes`, `details.versionId`,
 * `details.offeredVersionId`, `details.previousAgreementId`, `details.inheritingSubscriptionId`,
 * `details.providerAmountMinor`, `details.addonVersionId`, `details.why` and the `userId` of
 * `AGREEMENT_CUSTOMER_EXISTS`) survive in production instead of only in debug.
 */

/** The agreement reasons whose details are part of the public error contract. */
export const AGREEMENT_REASONS_WITH_PUBLIC_DETAILS: ReadonlySet<string> = new Set([
    'AGREEMENT_LINK_NO_LONGER_VALID',
    'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
    'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
    'AGREEMENT_CHILD_ACT_ON_PAYER',
    'AGREEMENT_ALREADY_OFFERED',
    'AGREEMENT_ALREADY_LIVE',
    'AGREEMENT_END_MODE_NOT_AVAILABLE',
    'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
    'AGREEMENT_VERSION_NOT_OFFERED',
    'AGREEMENT_PREVIOUS_NOT_ENDED',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
    'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
    'AGREEMENT_CUSTOMER_EXISTS'
]);

/**
 * Whether a reason is one of the agreement reasons whose details the API publishes.
 *
 * @param reason - A `reason` carried by a service error, or anything else.
 */
export function isAgreementReasonWithDetails(reason: unknown): boolean {
    return typeof reason === 'string' && AGREEMENT_REASONS_WITH_PUBLIC_DETAILS.has(reason);
}
