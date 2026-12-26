/**
 * @module services/commercial-proposal/proposal-issue
 *
 * Issues the draft of a proposal (HOS-3288, spec sections 10.3, 11 and 12): it
 * freezes the version, computes its `valid_until`, draws the PDF and stores both
 * in one transaction. Rendering happens BEFORE the transaction, from content
 * identified by `expectedUpdatedAt`, which is checked again under the lock, so a
 * slow render never holds the lock and a changed draft is never frozen.
 */

import { createHash } from 'node:crypto';
import type { DrizzleClient, SelectCommercialProposalVersion } from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    PROPOSAL_PDF_MAX_BYTES,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { ProposalRenderInput } from './commercial-proposal.ports.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { computeProposalValidUntil } from './proposal-status.js';
import { withLockedProposal } from './proposal-transaction.js';

/** What issuing a draft left, safe to log. */
export interface IssuedProposal {
    readonly id: string;
    readonly number: number;
    readonly versionNumber: number;
}

/** The SHA-256 of the rendered bytes, hex encoded. */
function sha256Hex(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** The render input of a draft frozen at `issuedAt`. */
function toRenderInput({
    draft,
    number,
    issuedAt,
    validUntil
}: {
    readonly draft: SelectCommercialProposalVersion;
    readonly number: number;
    readonly issuedAt: Date;
    readonly validUntil: string;
}): ProposalRenderInput {
    return {
        locale: draft.locale,
        number,
        versionNumber: draft.versionNumber,
        issuedAt,
        validUntil,
        recipientName: draft.recipientName,
        recipientCompany: draft.recipientCompany,
        content: draft.content,
        amountMinor: draft.amountMinor,
        cycle: draft.cycle,
        paymentMethod: draft.paymentMethod,
        conditionsText: draft.conditionsText,
        isDraft: false
    };
}

/**
 * Reads the draft and refuses when there is none or when it changed since the
 * caller read it, at millisecond precision (JSON dates drop the microseconds).
 */
async function readExpectedDraft({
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

/**
 * Freezes the draft as an issued version, storing the rendered PDF in the same
 * transaction. The issue instant is read from the clock once, before rendering,
 * and the same value is printed, stored as `issued_at` and used for the validity
 * and the activity. If the renderer throws the draft stays `DRAFT` and no
 * document row exists.
 *
 * @param input.deps - The service's collaborators
 * @param input.actorId - Who issues it
 * @param input.id - The proposal
 * @param input.expectedUpdatedAt - The draft's date as the caller read it
 * @param input.tx - Optional outer transaction
 * @returns The issued version, by id, number and version number
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED`, `PROPOSAL_NO_DRAFT`,
 *   `PROPOSAL_DRAFT_CHANGED` or `PROPOSAL_PDF_TOO_LARGE`
 */
export async function issueProposal({
    deps,
    actorId,
    id,
    expectedUpdatedAt,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly actorId: string;
    readonly id: string;
    readonly expectedUpdatedAt: string;
    readonly tx?: DrizzleClient;
}): Promise<IssuedProposal> {
    const renderer = deps.renderer;
    if (!renderer) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Commercial proposal PDF renderer is not configured'
        );
    }

    const proposal = await deps.proposalModel.findById({ id, tx });
    if (!proposal) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    assertNotErased(proposal);
    const draft = await readExpectedDraft({ deps, id, expectedUpdatedAt, tx });

    // The one read of the clock: printed and stored are the same instant.
    const issuedAt = deps.clock();
    const validUntil = computeProposalValidUntil({
        issuedAt,
        validityDays: draft.validityDays
    });
    const bytes = await renderer.render(
        toRenderInput({ draft, number: proposal.number, issuedAt, validUntil })
    );
    if (bytes.byteLength > PROPOSAL_PDF_MAX_BYTES) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_PDF_TOO_LARGE });
    }
    const sha256 = sha256Hex(bytes);

    return withLockedProposal({
        deps,
        id,
        tx,
        run: async ({ proposal: locked, tx: client }) => {
            // Re-checked under the lock: a draft changed during the render is
            // never frozen, and two issues leave one issued version.
            await readExpectedDraft({ deps, id, expectedUpdatedAt, tx: client });
            const issued = await deps.versionModel.markIssued({
                id: draft.id,
                validUntil,
                issuedAt,
                issuedBy: actorId,
                tx: client
            });
            if (!issued) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_DRAFT });
            }
            // After marking the version issued, so the immutability trigger
            // (which only watches UPDATE and DELETE) never sees the insert.
            await deps.documentModel.insertDocument({
                values: {
                    versionId: draft.id,
                    pdf: Buffer.from(bytes),
                    sha256,
                    byteSize: bytes.byteLength
                },
                tx: client
            });
            // Issuing a new version clears the answer (AC-4.7).
            await deps.proposalModel.clearOutcome({ id, tx: client });
            await deps.proposalModel.touchActivity({ id, at: issuedAt, tx: client });
            return { id, number: locked.number, versionNumber: draft.versionNumber };
        }
    });
}
