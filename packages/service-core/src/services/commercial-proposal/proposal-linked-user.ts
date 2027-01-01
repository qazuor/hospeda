/**
 * @module services/commercial-proposal/proposal-linked-user
 *
 * Links or unlinks the Hospeda account of a proposal (HOS-3298, spec section
 * 12). The link is optional and preloads the customer at conversion. It never
 * creates an account and never counts as activity, so it does not postpone the
 * retention erasure.
 */

import { type DrizzleClient, withTransaction } from '@repo/db';
import { COMMERCIAL_PROPOSAL_REASONS } from '@repo/schemas';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { assertLinkableUser } from './proposal-drafts.js';
import { withLockedProposal } from './proposal-transaction.js';

/**
 * Links an account, or unlinks it with `null`, in every state but erased and
 * converted, which refuse this like any other change. Only the account id is
 * stored, and linking never writes `last_activity_at`.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.userId - The account, or `null` to unlink
 * @param input.tx - Optional outer transaction
 * @returns The proposal, by id and number
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED`,
 *   `PROPOSAL_ALREADY_CONVERTED` or `PROPOSAL_USER_NOT_FOUND`
 */
export async function setProposalLinkedUser({
    deps,
    id,
    userId,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly userId: string | null;
    readonly tx?: DrizzleClient;
}): Promise<{ readonly id: string; readonly number: number }> {
    // Preserve refusal precedence without holding the proposal while waiting for a user.
    // withLockedProposal repeats these checks after the customer lock is acquired.
    const current = await deps.proposalModel.findById({ id, tx });
    if (!current) throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    assertNotErased(current);
    if (current.agreementId)
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ALREADY_CONVERTED });
    return withTransaction(async (client) => {
        // Users precede proposals, like agreement offers and account closure.
        if (userId !== null) {
            await assertLinkableUser({ deps, userId, tx: client, forUpdate: true });
        }
        return withLockedProposal({
            deps,
            id,
            tx: client,
            refuseConverted: true,
            run: async ({ proposal, tx: client }) => {
                await deps.proposalModel.setLinkedUser({ id, linkedUserId: userId, tx: client });
                return { id, number: proposal.number };
            }
        });
    }, tx);
}
