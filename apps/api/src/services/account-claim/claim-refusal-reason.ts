/**
 * Why a listing of a claim was not published, in the form the claim screen can explain
 * (HOS-3237).
 *
 * @module services/account-claim/claim-refusal-reason
 */

import { buildPublishRequirementsReason, NO_PLANS_AVAILABLE_MESSAGE } from '@repo/schemas';
import type { ServiceError } from '@repo/service-core';
import { missingRequirementsOf } from '../../mcp/tools/listing/publication-refusal-link';

/** Refusals the publication service only tells apart by their message. */
const REASON_BY_MESSAGE: Readonly<Record<string, string>> = {
    subscription_required: 'SUBSCRIPTION_REQUIRED',
    [NO_PLANS_AVAILABLE_MESSAGE]: 'NO_PLANS_AVAILABLE'
};

/**
 * Names a refusal of `ListingPublicationService`. An incomplete listing carries what it lacks,
 * in the same format for every vertical: a venue or an experience is refused with the names in
 * the message alone, which never reaches the customer.
 *
 * @param error - The refusal.
 * @returns What is stored as the failure reason and sent to the claim screen.
 */
export function claimRefusalReason(error: ServiceError): string {
    const missing = missingRequirementsOf({ reason: error.reason, message: error.message });
    if (missing.length > 0) return buildPublishRequirementsReason({ missing });
    return error.reason ?? REASON_BY_MESSAGE[error.message] ?? error.code;
}
