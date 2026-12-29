/**
 * @module services/commercial-proposal/proposal-outcome
 *
 * Records and clears the customer's answer (HOS-3289, spec section 11): staff
 * marks a proposal accepted or rejected and can undo it. Nothing is emailed and
 * nothing is granted. The displayed status that results is derived later by
 * `resolveProposalStatus`.
 */

import type { DrizzleClient } from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalOutcome,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import { proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { isProposalPastValidity } from './proposal-status.js';
import { withLockedProposal } from './proposal-transaction.js';

/** The recorded answer, safe to log. */
export interface ProposalOutcomeResult {
    readonly id: string;
    readonly number: number;
    readonly versionNumber: number;
}

/**
 * Records the answer of the latest issued version. The refusal order is: an open
 * draft, no issued version, a version that is not the latest, an answer already
 * set, and accepting an expired version. Rejecting an expired version is allowed.
 *
 * @param input.deps - The service's collaborators
 * @param input.actorId - Who records it
 * @param input.id - The proposal
 * @param input.versionNumber - The version the answer refers to
 * @param input.outcome - `ACCEPTED` or `REJECTED`
 * @param input.note - Optional note, already free of control characters
 * @param input.tx - Optional outer transaction
 * @returns The answer, by id, number and version number
 * @throws {ServiceError} A state conflict reason
 */
export async function setProposalOutcome({
    deps,
    actorId,
    id,
    versionNumber,
    outcome,
    note,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly actorId: string;
    readonly id: string;
    readonly versionNumber: number;
    readonly outcome: CommercialProposalOutcome;
    readonly note?: string;
    readonly tx?: DrizzleClient;
}): Promise<ProposalOutcomeResult> {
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
            if (latest.versionNumber !== versionNumber) {
                throw proposalError({
                    reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_LATEST_VERSION
                });
            }
            if (proposal.outcome !== null) {
                throw proposalError({
                    reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_OUTCOME_ALREADY_SET
                });
            }
            const now = deps.clock();
            if (
                outcome === 'ACCEPTED' &&
                latest.validUntil !== null &&
                isProposalPastValidity({ validUntil: latest.validUntil, now })
            ) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_EXPIRED });
            }
            await deps.proposalModel.setOutcome({
                id,
                values: {
                    outcome,
                    outcomeVersionId: latest.id,
                    outcomeNote: note ?? null,
                    outcomeAt: now,
                    outcomeBy: actorId
                },
                tx: client
            });
            await deps.proposalModel.touchActivity({ id, at: now, tx: client });
            return { id, number: proposal.number, versionNumber };
        }
    });
}

/**
 * Clears the recorded answer. The resulting status is derived later by
 * `resolveProposalStatus`: `ISSUED` or `EXPIRED` according to the date.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.tx - Optional outer transaction
 * @returns The proposal, by id and number, and the version whose answer was undone
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED` or `PROPOSAL_NO_OUTCOME`
 */
export async function clearProposalOutcome({
    deps,
    id,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly tx?: DrizzleClient;
}): Promise<ProposalOutcomeResult> {
    return withLockedProposal({
        deps,
        id,
        tx,
        refuseConverted: true,
        run: async ({ proposal, tx: client }) => {
            if (proposal.outcome === null) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_OUTCOME });
            }
            // Read before clearing: the proposal forgets the version it answered.
            const versions = await deps.versionModel.listByProposal({ proposalId: id, tx: client });
            const answered = versions.find((version) => version.id === proposal.outcomeVersionId);
            if (!answered) {
                // Unreachable: a check constraint and a foreign key tie the two.
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'The answered version of the proposal is missing'
                );
            }
            await deps.proposalModel.clearOutcome({ id, tx: client });
            await deps.proposalModel.touchActivity({ id, at: deps.clock(), tx: client });
            return { id, number: proposal.number, versionNumber: answered.versionNumber };
        }
    });
}
