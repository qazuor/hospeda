/**
 * @module services/commercial-proposal/proposal-draft-read
 *
 * Reads the open draft and refuses when there is none or when it changed since
 * the caller read it (HOS-3250, spec section 11). Shared by saving and issuing,
 * which both re-check the date under the lock, at millisecond precision (JSON
 * dates drop PostgreSQL's microseconds).
 */

import type { DrizzleClient, SelectCommercialProposalVersion } from '@repo/db';
import { COMMERCIAL_PROPOSAL_REASONS } from '@repo/schemas';
import { proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';

/**
 * Reads the draft and refuses when there is none or when it changed since the
 * caller read it.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.expectedUpdatedAt - The draft's date as the caller read it
 * @param input.tx - Optional transaction
 * @returns The draft
 * @throws {ServiceError} `PROPOSAL_NO_DRAFT` or `PROPOSAL_DRAFT_CHANGED`
 */
export async function readExpectedDraft({
    deps,
    id,
    expectedUpdatedAt,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly expectedUpdatedAt: string;
    readonly tx?: DrizzleClient;
}): Promise<SelectCommercialProposalVersion> {
    const draft = await deps.versionModel.findDraft({ proposalId: id, tx });
    if (!draft) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_DRAFT });
    }
    if (draft.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_CHANGED });
    }
    return draft;
}
