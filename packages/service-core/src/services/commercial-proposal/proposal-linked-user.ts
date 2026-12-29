/**
 * @module services/commercial-proposal/proposal-linked-user
 *
 * Links or unlinks the Hospeda account of a proposal (HOS-3298, spec section
 * 12). The link is optional and preloads the customer at conversion. It never
 * creates an account and never counts as activity, so it does not postpone the
 * retention erasure.
 */

import type { DrizzleClient } from '@repo/db';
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
    return withLockedProposal({
        deps,
        id,
        tx,
        refuseConverted: true,
        run: async ({ proposal, tx: client }) => {
            if (userId !== null) {
                // Lock the account row: a delete between the check and the
                // UPDATE would otherwise answer 500 instead of 404.
                await assertLinkableUser({ deps, userId, tx: client, forUpdate: true });
            }
            await deps.proposalModel.setLinkedUser({ id, linkedUserId: userId, tx: client });
            return { id, number: proposal.number };
        }
    });
}
