/**
 * @module services/commercial-proposal/proposal-email-preview
 *
 * Renders the HTML a proposal email would show (HOS-3317, spec section 12). It
 * only reads: the proposal and the version are loaded, and the mailer renders
 * the subject and body with the version's language and a non-functional opt-out
 * link. Nothing is written and previewing never counts as activity.
 */

import type { DrizzleClient } from '@repo/db';
import { COMMERCIAL_PROPOSAL_REASONS, ServiceErrorCode, type TiptapDocument } from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import {
    buildDirectEmailOptOutUrl,
    DIRECT_EMAIL_NON_FUNCTIONAL_OPT_OUT_TOKEN
} from '../direct-email/direct-email-token.helpers.js';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';

/** The rendered preview, safe to hand to the route. */
export interface ProposalEmailPreview {
    readonly subject: string;
    readonly html: string;
}

/**
 * Renders the email of one version with the real layout, without sending or
 * writing anything. The opt-out link carries the non-functional token, so it
 * renders but does nothing.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.versionNumber - The version
 * @param input.subject - The subject to render
 * @param input.bodyJson - The TipTap body to render
 * @param input.tx - Optional transaction
 * @returns The subject and the full HTML
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED`, or an internal
 *   error when the mailer is not configured
 */
export async function previewProposalEmail({
    deps,
    id,
    versionNumber,
    subject,
    bodyJson,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly versionNumber: number;
    readonly subject: string;
    readonly bodyJson: TiptapDocument;
    readonly tx?: DrizzleClient;
}): Promise<ProposalEmailPreview> {
    const proposal = await deps.proposalModel.findById({ id, tx });
    if (!proposal) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    assertNotErased(proposal);
    const version = await deps.versionModel.findByNumber({ proposalId: id, versionNumber, tx });
    if (!version) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    const mailer = deps.mailer;
    if (!mailer) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'Commercial proposal email rendering is not configured'
        );
    }
    const optOutUrl = buildDirectEmailOptOutUrl({
        siteUrl: deps.siteUrl,
        token: DIRECT_EMAIL_NON_FUNCTIONAL_OPT_OUT_TOKEN,
        locale: version.locale
    });
    const html = await mailer.renderHtml({
        subject,
        bodyJson,
        optOutUrl,
        isTest: false,
        locale: version.locale
    });
    return { subject, html };
}
