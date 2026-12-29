/**
 * @module services/commercial-proposal/proposal-detail
 *
 * The detail of a proposal (HOS-3290, spec section 8.3): versions with the
 * metadata of their PDF (never the bytes), authors, emails and, with an open
 * draft, catalog warnings. It only reads. An erased proposal is returned too,
 * with its personal fields empty.
 */

import type {
    DrizzleClient,
    ProposalSendRow,
    SelectCommercialProposal,
    SelectCommercialProposalVersion
} from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalDetail,
    CommercialProposalDetailSchema,
    type CommercialProposalSend,
    type CommercialProposalWarning,
    type DirectEmailRecipientStatusEnum,
    resolveProposalConditions
} from '@repo/schemas';
import { proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { buildProposalCatalogWarnings } from './proposal-catalog-warnings.js';
import { resolveProposalSendStatus } from './proposal-send-status.js';
import { resolveProposalStatus } from './proposal-status.js';

/** One stored email as staff reads it. */
function toSend({
    row,
    erased
}: {
    readonly row: ProposalSendRow;
    readonly erased: boolean;
}): CommercialProposalSend {
    const status = resolveProposalSendStatus({
        status: row.status as DirectEmailRecipientStatusEnum,
        errorMessage: row.errorMessage
    });
    return {
        id: row.id,
        to: erased ? '' : row.to,
        subject: erased ? '' : row.subject,
        status,
        // The markers of `unknown` and `skipped` are not errors to show.
        error: erased || status === 'unknown' || status === 'skipped' ? null : row.errorMessage,
        createdAt: row.createdAt
    };
}

/** Warnings of the open draft, none without one or once erased. */
async function readDraftCatalog({
    deps,
    proposal,
    versions
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly proposal: SelectCommercialProposal;
    readonly versions: readonly SelectCommercialProposalVersion[];
}): Promise<{
    warnings: CommercialProposalWarning[];
    draftLineBases: NonNullable<CommercialProposalDetail['draftLineBases']>;
}> {
    const draft = versions.find((version) => version.status === 'DRAFT');
    if (!draft || proposal.erasedAt) return { warnings: [], draftLineBases: [] };
    const [catalog, defaults, bases] = await Promise.all([
        deps.catalogReader.readCatalog(),
        deps.settingsReader.getProposalDefaults(),
        deps.catalogReader.readPlanVersions({
            planVersionIds: [...new Set(draft.content.lines.map((line) => line.planVersionId))]
        })
    ]);
    const byId = new Map(bases.map((base) => [base.planVersionId, base]));
    const draftLineBases = draft.content.lines.map((line) => {
        const base = byId.get(line.planVersionId);
        return base
            ? {
                  planVersionId: base.planVersionId,
                  entitlements: base.entitlements.map(({ key, quota }) => ({ key, quota })),
                  limits: base.limits.map(({ key, value }) => ({ key, value }))
              }
            : null;
    });
    const warnings = buildProposalCatalogWarnings({
        draft,
        catalog,
        labels: deps.labelResolver,
        currentConditions: resolveProposalConditions({
            conditions: defaults.conditions,
            locale: draft.locale
        })
    });
    return { warnings, draftLineBases };
}

/**
 * Reads one proposal with everything its page shows.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.tx - Optional transaction
 * @returns The detail
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`
 */
export async function readProposalDetail({
    deps,
    id,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly tx?: DrizzleClient;
}): Promise<CommercialProposalDetail> {
    const proposal = await deps.proposalModel.findById({ id, tx });
    if (!proposal) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    const versions = await deps.versionModel.listByProposal({ proposalId: id, tx });
    const versionIds = versions.map((version) => version.id);
    const authorIds = [
        proposal.outcomeBy,
        ...versions.flatMap((version) => [version.createdBy, version.issuedBy])
    ].filter((userId): userId is string => userId !== null);
    const [documents, sends, names, draftCatalog] = await Promise.all([
        deps.documentModel.findMetaByVersionIds({ versionIds, tx }),
        deps.sendsModel.findByVersionIds({ versionIds, tx }),
        deps.proposalModel.findStaffNames({ userIds: [...new Set(authorIds)], tx }),
        readDraftCatalog({ deps, proposal, versions })
    ]);
    const nameOf = (userId: string | null): string | null =>
        userId === null ? null : (names.get(userId) ?? null);
    const erased = proposal.erasedAt !== null;
    const { status, showsOutcome, lastIssuedVersion } = resolveProposalStatus({
        proposal,
        versions,
        now: deps.clock()
    });
    // The default email prefill, only for an issued version, and only when the
    // email copy port is wired (phase 4a). An erased proposal never carries it.
    const defaultEmail =
        erased ||
        lastIssuedVersion === null ||
        lastIssuedVersion.validUntil === null ||
        !deps.emailCopy
            ? null
            : deps.emailCopy.buildDefaultEmail({
                  locale: lastIssuedVersion.locale,
                  recipientName: lastIssuedVersion.recipientName,
                  number: proposal.number,
                  validUntil: lastIssuedVersion.validUntil
              });

    // Parsing drops every column the response does not name.
    return CommercialProposalDetailSchema.parse({
        ...proposal,
        status,
        showsOutcome,
        linkedUserId: erased ? null : proposal.linkedUserId,
        outcomeNote: erased ? null : proposal.outcomeNote,
        outcomeVersionNumber:
            versions.find((version) => version.id === proposal.outcomeVersionId)?.versionNumber ??
            null,
        outcomeByName: nameOf(proposal.outcomeBy),
        versions: versions.map((version) => {
            const document = documents.find((entry) => entry.versionId === version.id);
            // Author ids are taken out of the spread: they leave only as names.
            const { issuedBy, createdBy, proposalId, createdAt, ...stored } = version;
            return {
                ...stored,
                recipientName: erased ? '' : version.recipientName,
                recipientEmail: erased ? '' : version.recipientEmail,
                recipientCompany: erased ? null : version.recipientCompany,
                content: erased ? { ...version.content, items: [] } : version.content,
                issuedByName: nameOf(issuedBy),
                createdByName: nameOf(createdBy),
                document: document
                    ? { sha256: document.sha256, byteSize: document.byteSize }
                    : null,
                sends: sends
                    .filter((row) => row.versionId === version.id)
                    .map((row) => toSend({ row, erased }))
            };
        }),
        ...draftCatalog,
        defaultEmail
    });
}
