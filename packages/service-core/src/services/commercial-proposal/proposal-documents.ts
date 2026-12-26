/**
 * @module services/commercial-proposal/proposal-documents
 *
 * Reads the PDF of a version (HOS-3293, spec section 12): the stored bytes of an
 * issued version, verified against their SHA-256, or a watermarked render of a
 * draft. Nothing is written, and downloading never counts as activity.
 */

import { createHash } from 'node:crypto';
import type { DrizzleClient, SelectCommercialProposalVersion } from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalLocale,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { ProposalRenderInput } from './commercial-proposal.ports.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { computeProposalValidUntil } from './proposal-status.js';

/** The PDF of a version, safe to hand to the route. */
export interface ProposalPdf {
    readonly bytes: Uint8Array;
    readonly locale: CommercialProposalLocale;
    readonly number: number;
    readonly versionNumber: number;
}

/** The SHA-256 of a buffer, hex encoded. */
function sha256Hex(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** The render input of a draft, dated as if it were issued today. */
function toDraftRenderInput({
    version,
    number,
    issuedAt
}: {
    readonly version: SelectCommercialProposalVersion;
    readonly number: number;
    readonly issuedAt: Date;
}): ProposalRenderInput {
    return {
        locale: version.locale,
        number,
        versionNumber: version.versionNumber,
        issuedAt,
        validUntil: computeProposalValidUntil({
            issuedAt,
            validityDays: version.validityDays
        }),
        recipientName: version.recipientName,
        recipientCompany: version.recipientCompany,
        content: version.content,
        amountMinor: version.amountMinor,
        cycle: version.cycle,
        paymentMethod: version.paymentMethod,
        conditionsText: version.conditionsText,
        isDraft: true
    };
}

/** A corrupted document: nothing personal, only ids, reaches the log. */
function corruptedDocument(id: string, versionNumber: number): ServiceError {
    return new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        'Stored proposal PDF does not match its recorded hash',
        { proposalId: id, versionNumber }
    );
}

/**
 * Reads the PDF of one version. An issued version returns its stored bytes after
 * verifying their hash; a draft is rendered with a watermark and the dates it
 * would carry if issued today, without writing anything.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.versionNumber - The version
 * @param input.tx - Optional transaction
 * @returns The bytes and the fields the file name is built from
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND` or `PROPOSAL_ERASED`; an internal
 *   error when the stored bytes no longer match their hash
 */
export async function readProposalPdf({
    deps,
    id,
    versionNumber,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly versionNumber: number;
    readonly tx?: DrizzleClient;
}): Promise<ProposalPdf> {
    const proposal = await deps.proposalModel.findById({ id, tx });
    if (!proposal) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    assertNotErased(proposal);

    const version = await deps.versionModel.findByNumber({ proposalId: id, versionNumber, tx });
    if (!version) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }

    if (version.status === 'ISSUED') {
        const document = await deps.documentModel.findByVersionId({ versionId: version.id, tx });
        if (!document || sha256Hex(document.pdf) !== document.sha256) {
            throw corruptedDocument(id, versionNumber);
        }
        return {
            bytes: document.pdf,
            locale: version.locale,
            number: proposal.number,
            versionNumber
        };
    }

    const renderer = deps.renderer;
    if (!renderer) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Commercial proposal PDF renderer is not configured'
        );
    }
    const issuedAt = deps.clock();
    const bytes = await renderer.render(
        toDraftRenderInput({ version, number: proposal.number, issuedAt })
    );
    return { bytes, locale: version.locale, number: proposal.number, versionNumber };
}
