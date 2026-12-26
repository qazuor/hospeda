/**
 * @module services/commercial-proposal/proposal-drafts
 *
 * Create, save and discard the draft of a proposal (HOS-3287, spec sections 11
 * and 12). The catalog is read and the content built BEFORE the transaction;
 * inside it, the draft and its date are checked again under the lock. No row of
 * any billing or vertical table is written.
 */

import {
    type CommercialProposalDraftValues,
    type DrizzleClient,
    type SelectCommercialProposalVersion,
    withTransaction
} from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalContent,
    type CommercialProposalCreateInput,
    type CommercialProposalDraftInput,
    type CommercialProposalDraftUpdateInput
} from '@repo/schemas';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { ProposalPlanVersion } from './commercial-proposal.ports.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { assertProposalDraftShape, validateProposalDraft } from './proposal-content.validation.js';
import { buildProposalDraftValues, type StoredProposalDraft } from './proposal-draft-content.js';
import { withLockedProposal } from './proposal-transaction.js';

/** The draft a create or save left, which the next save must name. */
export interface SavedProposalDraft {
    readonly id: string;
    readonly number: number;
    readonly versionNumber: number;
    readonly updatedAt: Date;
}

/** What discarding a draft did. */
export interface DiscardedProposalDraft {
    /** `true` when nothing was ever issued, so the proposal went with it. */
    readonly proposalDeleted: boolean;
    /** Number of the discarded version. */
    readonly versionNumber: number;
}

/**
 * Refuses to link an account that does not exist or was deleted. It never
 * creates an account nor looks one up by email.
 *
 * @param input.deps - The service's collaborators
 * @param input.userId - The account
 * @param input.tx - Optional transaction
 * @param input.forUpdate - Lock the account row until the transaction ends, so
 *   a concurrent delete cannot slip between this check and the write
 * @throws {ServiceError} `PROPOSAL_USER_NOT_FOUND`
 */
export async function assertLinkableUser({
    deps,
    userId,
    tx,
    forUpdate = false
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly userId: string;
    readonly tx?: DrizzleClient;
    readonly forUpdate?: boolean;
}): Promise<void> {
    if (await deps.proposalModel.isLinkableUser({ id: userId, tx, forUpdate })) return;
    throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_USER_NOT_FOUND });
}

/** Validates a draft against today's catalog and builds its version row. */
async function buildValues({
    deps,
    input,
    stored
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly input: CommercialProposalDraftInput;
    readonly stored: StoredProposalDraft | null;
}): Promise<CommercialProposalDraftValues> {
    const [catalog, defaults] = await Promise.all([
        deps.catalogReader.readCatalog(),
        deps.settingsReader.getProposalDefaults()
    ]);
    const content: CommercialProposalContent | null = stored?.content ?? null;
    validateProposalDraft({ input, stored: content, catalog });

    const found = await Promise.all(
        input.lines.map((line) =>
            deps.catalogReader.readPlanVersion({ planVersionId: line.planVersionId })
        )
    );
    return buildProposalDraftValues({
        input,
        stored,
        catalog,
        planVersions: found.filter((plan): plan is ProposalPlanVersion => plan !== null),
        labels: deps.labelResolver,
        defaults
    });
}

/**
 * Creates a proposal with version 1 as its draft, in one transaction.
 *
 * @param input.deps - The service's collaborators
 * @param input.actorId - Who creates it
 * @param input.data - The validated body
 * @param input.tx - Optional outer transaction
 * @returns The new proposal and its draft date
 * @throws {ServiceError} A content reason or `PROPOSAL_USER_NOT_FOUND`
 */
export async function createProposal({
    deps,
    actorId,
    data,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly actorId: string;
    readonly data: CommercialProposalCreateInput;
    readonly tx?: DrizzleClient;
}): Promise<SavedProposalDraft> {
    const { linkedUserId, ...input } = data;
    // Refusal order: shape (400), existence (404), catalog rules.
    assertProposalDraftShape(input);
    if (linkedUserId !== undefined) {
        await assertLinkableUser({ deps, userId: linkedUserId, tx });
    }
    const values = await buildValues({ deps, input, stored: null });

    return withTransaction(async (client) => {
        const proposal = await deps.proposalModel.insertProposal({
            values: {
                linkedUserId: linkedUserId ?? null,
                lastActivityAt: deps.clock(),
                createdBy: actorId
            },
            tx: client
        });
        const draft = await deps.versionModel.insertDraft({
            values: { ...values, proposalId: proposal.id, versionNumber: 1, createdBy: actorId },
            tx: client
        });
        if (!draft.inserted) {
            throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_EXISTS });
        }
        return {
            id: proposal.id,
            number: proposal.number,
            versionNumber: draft.version.versionNumber,
            updatedAt: draft.version.updatedAt
        };
    }, tx);
}

/**
 * The draft a save replaces, refused when there is none or when it changed since
 * the caller read it. Compared in milliseconds: PostgreSQL keeps microseconds
 * and a JSON date drops them.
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
 * Replaces the content of the draft, unless someone saved it in between.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.data - The validated body
 * @param input.tx - Optional outer transaction
 * @returns The saved draft and its new date
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED`, `PROPOSAL_NO_DRAFT`,
 *   `PROPOSAL_DRAFT_CHANGED` or a content reason
 */
export async function saveProposalDraft({
    deps,
    id,
    data,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly data: CommercialProposalDraftUpdateInput;
    readonly tx?: DrizzleClient;
}): Promise<SavedProposalDraft> {
    const { expectedUpdatedAt, ...input } = data;
    // Refusal order: shape (400), existence (404), state, catalog rules.
    assertProposalDraftShape(input);
    const found = await deps.proposalModel.findById({ id, tx });
    if (!found) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    assertNotErased(found);
    const stored = await readExpectedDraft({ deps, id, expectedUpdatedAt, tx });
    const values = await buildValues({ deps, input, stored });

    return withLockedProposal({
        deps,
        id,
        tx,
        run: async ({ proposal, tx: client }) => {
            const draft = await readExpectedDraft({ deps, id, expectedUpdatedAt, tx: client });
            const updated = await deps.versionModel.updateDraft({
                id: draft.id,
                values,
                tx: client
            });
            if (!updated) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_DRAFT });
            }
            await deps.proposalModel.touchActivity({ id, at: deps.clock(), tx: client });
            return {
                id,
                number: proposal.number,
                versionNumber: updated.versionNumber,
                updatedAt: updated.updatedAt
            };
        }
    });
}

/**
 * Deletes the draft. A proposal that was never issued goes with it; otherwise it
 * reads as its last issued version again.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.tx - Optional outer transaction
 * @returns What was deleted
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED` or `PROPOSAL_NO_DRAFT`
 */
export async function discardProposalDraft({
    deps,
    id,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly tx?: DrizzleClient;
}): Promise<DiscardedProposalDraft> {
    return withLockedProposal({
        deps,
        id,
        tx,
        run: async ({ tx: client }) => {
            const draft = await deps.versionModel.findDraft({ proposalId: id, tx: client });
            if (!draft) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_DRAFT });
            }
            await deps.versionModel.deleteDraft({ id: draft.id, tx: client });
            const issued = await deps.versionModel.findLatestIssued({
                proposalId: id,
                tx: client
            });
            if (issued) {
                await deps.proposalModel.touchActivity({ id, at: deps.clock(), tx: client });
            } else {
                await deps.proposalModel.deleteProposal({ id, tx: client });
            }
            return { proposalDeleted: !issued, versionNumber: draft.versionNumber };
        }
    });
}
