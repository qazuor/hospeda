/**
 * @module services/commercial-proposal/commercial-proposal.errors
 *
 * Refusals of the commercial proposal service (HOS-3250, spec section 12). The
 * reason travels in `ServiceError.reason`; `apps/api` turns it into the HTTP
 * status. No message or detail ever carries text the user typed.
 */

import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalReason,
    PROPOSAL_UNPROCESSABLE_REASONS,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types/index.js';

const NOT_FOUND_REASONS: ReadonlySet<CommercialProposalReason> = new Set([
    COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND,
    COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_USER_NOT_FOUND
]);

const VALIDATION_REASONS: ReadonlySet<CommercialProposalReason> = new Set([
    COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DUPLICATE_VERTICAL,
    COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_TEXT_NOT_PRINTABLE,
    ...PROPOSAL_UNPROCESSABLE_REASONS
]);

/** The `ServiceErrorCode` of a refusal reason. */
function codeFor(reason: CommercialProposalReason): ServiceErrorCode {
    if (NOT_FOUND_REASONS.has(reason)) return ServiceErrorCode.NOT_FOUND;
    if (VALIDATION_REASONS.has(reason)) return ServiceErrorCode.VALIDATION_ERROR;
    return ServiceErrorCode.ALREADY_EXISTS;
}

/**
 * Builds the refusal of a commercial proposal operation.
 *
 * @param input.reason - Why the operation is refused
 * @param input.path - Field of the content that fails, e.g. `lines.0.complements.1`
 * @returns The error to throw
 */
export function proposalError({
    reason,
    path
}: {
    readonly reason: CommercialProposalReason;
    readonly path?: string;
}): ServiceError {
    return new ServiceError(
        codeFor(reason),
        `Commercial proposal request refused: ${reason}`,
        path === undefined ? undefined : { path },
        reason
    );
}

/**
 * Refuses any operation on a proposal whose personal data was erased.
 *
 * @param proposal - The stored proposal
 * @throws {ServiceError} `PROPOSAL_ERASED` when `erasedAt` is set
 */
export function assertNotErased(proposal: { readonly erasedAt: Date | null }): void {
    if (proposal.erasedAt === null) return;
    throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ERASED });
}
