/**
 * @module services/commercial-proposal/proposal-versions
 *
 * Opens a new version of a proposal (HOS-3289, spec section 11): a copy of the
 * latest issued version as a draft with the next number. "Renew" and "New
 * version" are the same operation. The answer is left alone; issuing clears it.
 */

import type { CommercialProposalDraftValues, DrizzleClient } from '@repo/db';
import { COMMERCIAL_PROPOSAL_REASONS } from '@repo/schemas';
import { proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { withLockedProposal } from './proposal-transaction.js';

/** The draft a new version left, safe to log. */
export interface OpenedProposalVersion {
    readonly id: string;
    readonly number: number;
    readonly versionNumber: number;
    readonly updatedAt: Date;
}

/**
 * Copies the latest issued version into a draft with the next number. It copies
 * the content, recipient, amount, cycle, payment method, language, conditions
 * and validity; nothing is resolved against today's catalog and the answer is
 * not touched (issuing clears it).
 *
 * @param input.deps - The service's collaborators
 * @param input.actorId - Who opens the version
 * @param input.id - The proposal
 * @param input.tx - Optional outer transaction
 * @returns The new draft, by id, number, version number and date
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED`,
 *   `PROPOSAL_DRAFT_EXISTS` or `PROPOSAL_NOT_ISSUED`
 */
export async function createVersion({
    deps,
    actorId,
    id,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly actorId: string;
    readonly id: string;
    readonly tx?: DrizzleClient;
}): Promise<OpenedProposalVersion> {
    return withLockedProposal({
        deps,
        id,
        tx,
        refuseConverted: true,
        run: async ({ proposal, tx: client }) => {
            const open = await deps.versionModel.findDraft({ proposalId: id, tx: client });
            if (open) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_EXISTS });
            }
            const latest = await deps.versionModel.findLatestIssued({ proposalId: id, tx: client });
            if (!latest) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_ISSUED });
            }
            const values: CommercialProposalDraftValues = {
                locale: latest.locale,
                recipientName: latest.recipientName,
                recipientEmail: latest.recipientEmail,
                recipientCompany: latest.recipientCompany,
                content: latest.content,
                amountMinor: latest.amountMinor,
                cycle: latest.cycle,
                paymentMethod: latest.paymentMethod,
                validityDays: latest.validityDays,
                conditionsText: latest.conditionsText
            };
            const created = await deps.versionModel.insertDraft({
                values: {
                    ...values,
                    proposalId: id,
                    versionNumber: latest.versionNumber + 1,
                    createdBy: actorId
                },
                tx: client
            });
            if (!created.inserted) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_EXISTS });
            }
            await deps.proposalModel.touchActivity({ id, at: deps.clock(), tx: client });
            return {
                id,
                number: proposal.number,
                versionNumber: created.version.versionNumber,
                updatedAt: created.version.updatedAt
            };
        }
    });
}
