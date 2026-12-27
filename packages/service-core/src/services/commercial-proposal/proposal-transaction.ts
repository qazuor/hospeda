/**
 * @module services/commercial-proposal/proposal-transaction
 *
 * The one way a proposal changes state (HOS-3287, spec section 11): inside a
 * transaction that holds the lock of its row.
 */

import { type DrizzleClient, type SelectCommercialProposal, withTransaction } from '@repo/db';
import { COMMERCIAL_PROPOSAL_REASONS } from '@repo/schemas';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';

/** What a transition works with while the row is locked. */
export interface LockedProposal {
    readonly proposal: SelectCommercialProposal;
    readonly tx: DrizzleClient;
}

/**
 * Opens a transaction (or joins the given one), locks the proposal row and runs
 * the transition. Anything `run` throws rolls the whole transition back.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.tx - Optional outer transaction
 * @param input.refuseConverted - When `true`, a proposal already converted into
 *   an agreement is refused with `PROPOSAL_ALREADY_CONVERTED` (phase 5)
 * @param input.run - The transition
 * @returns What `run` returns
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED` or
 *   `PROPOSAL_ALREADY_CONVERTED`
 */
export async function withLockedProposal<T>({
    deps,
    id,
    tx,
    refuseConverted = false,
    run
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly tx?: DrizzleClient;
    readonly refuseConverted?: boolean;
    readonly run: (locked: LockedProposal) => Promise<T>;
}): Promise<T> {
    return withTransaction(async (client) => {
        const proposal = await deps.proposalModel.lockById({ id, tx: client });
        if (!proposal) {
            throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
        }
        assertNotErased(proposal);
        // A converted proposal cannot be renewed, answered or undone (phase 5).
        if (refuseConverted && proposal.agreementId) {
            throw proposalError({
                reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ALREADY_CONVERTED
            });
        }
        return run({ proposal, tx: client });
    }, tx);
}
