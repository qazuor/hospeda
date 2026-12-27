/**
 * @module services/commercial-proposal/proposal-send
 *
 * Sends the latest issued version of a proposal by email with its stored PDF
 * attached (HOS-3318, spec sections 11 and 13.2). Sending is not a transition:
 * a short transaction locks the proposal, re-checks the state and writes
 * `last_activity_at`, then closes before the provider is called. The stored
 * bytes are used, never re-rendered, and their SHA-256 is verified.
 */

import type { CommercialProposalSendResult, TiptapDocument } from '@repo/schemas';
import { COMMERCIAL_PROPOSAL_REASONS, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { sha256Hex } from './proposal-pdf-hash.js';
import { isProposalPastValidity } from './proposal-status.js';
import { withLockedProposal } from './proposal-transaction.js';

/** Content type of the attached PDF. */
const PDF_CONTENT_TYPE = 'application/pdf';

/** A corrupted stored document: nothing personal, only ids, reaches the log. */
function corruptedDocument(id: string, versionNumber: number): ServiceError {
    return new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        'Stored proposal PDF does not match its recorded hash',
        { proposalId: id, versionNumber }
    );
}

/** The sender email of the actor, lowercased, or `null` when the admin has none. */
function senderEmail(actor: { readonly email?: string | null }): string | null {
    const email = actor.email?.trim().toLowerCase();
    return email ? email : null;
}

/**
 * Sends the latest issued version of a proposal. The refusal order is: the
 * proposal exists, is not erased, the key is new (a repeated key returns the
 * stored result even if the proposal expired in between), the sender has an
 * email, the version is issued, is the latest issued one and is still valid.
 * A repeated key with a different admin, version, recipient, subject or message
 * answers `PROPOSAL_SEND_KEY_CONFLICT`.
 *
 * The PDF bytes are read from the stored document and verified against their
 * SHA-256; the renderer is never called. From and reply-to come from the
 * session, never from the client. Sending neither extends the validity nor
 * changes the state.
 *
 * @param input.deps - The service's collaborators
 * @param input.actor - The admin sending the email
 * @param input.id - The proposal
 * @param input.versionNumber - The issued version to send
 * @param input.to - The recipient
 * @param input.subject - The subject (already single line)
 * @param input.bodyJson - The message body
 * @param input.idempotencyKey - The client UUID of the send
 * @returns The send result: `sent`, `failed`, `suppressed`, `skipped` or `unknown`
 * @throws {ServiceError} A refusal reason, or an internal error when the stored
 *   bytes no longer match their hash
 */
export async function sendProposal(input: {
    readonly deps: CommercialProposalServiceDeps;
    readonly actor: { readonly id: string; readonly name?: string; readonly email?: string | null };
    readonly id: string;
    readonly versionNumber: number;
    readonly to: string;
    readonly subject: string;
    readonly bodyJson: TiptapDocument;
    readonly idempotencyKey: string;
}): Promise<CommercialProposalSendResult> {
    const { deps, actor, id, versionNumber, to, subject, bodyJson, idempotencyKey } = input;

    const mailer = deps.proposalMailer;
    if (!mailer) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'Direct email delivery is not configured (mailer missing).',
            undefined,
            'DIRECT_EMAIL_NOT_CONFIGURED'
        );
    }
    const fileName = deps.fileName;
    if (!fileName) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Commercial proposal file name builder is not configured'
        );
    }

    // Exists, not erased, then the version.
    const proposal = await deps.proposalModel.findById({ id });
    if (!proposal) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    assertNotErased(proposal);
    const version = await deps.versionModel.findByNumber({ proposalId: id, versionNumber });
    if (!version) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }

    // A repeated key returns the stored result before any state check, so a
    // proposal that expired in between still replays (AC-3.2).
    const replayed = await mailer.findReplay({
        idempotencyKey,
        actorId: actor.id,
        versionId: version.id,
        to,
        subject,
        bodyJson
    });
    if (replayed) return replayed;

    // The sender's own address is the reply-to; the client cannot send it.
    const replyTo = senderEmail(actor);
    if (replyTo === null) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The sending admin has no email on file.',
            undefined,
            'DIRECT_EMAIL_SENDER_EMAIL_MISSING'
        );
    }

    if (version.status !== 'ISSUED') {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_ISSUED });
    }
    const latest = await deps.versionModel.findLatestIssued({ proposalId: id });
    if (!latest || latest.versionNumber !== versionNumber) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_LATEST_VERSION });
    }
    const now = deps.clock();
    if (
        version.validUntil !== null &&
        isProposalPastValidity({ validUntil: version.validUntil, now })
    ) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_EXPIRED });
    }

    // The stored bytes, verified, never re-rendered.
    const document = await deps.documentModel.findByVersionId({ versionId: version.id });
    if (!document || sha256Hex(document.pdf) !== document.sha256) {
        throw corruptedDocument(id, versionNumber);
    }
    const attachment = {
        filename: fileName.buildFileName({
            locale: version.locale,
            number: proposal.number,
            versionNumber
        }),
        content: document.pdf,
        contentType: PDF_CONTENT_TYPE
    };

    // The short transaction: lock the proposal, re-check the state and write the
    // activity, then close it BEFORE the provider is called. No outer
    // transaction is ever joined here (spec section 11).
    await withLockedProposal({
        deps,
        id,
        run: async ({ tx: client }) => {
            const current = await deps.versionModel.findByNumber({
                proposalId: id,
                versionNumber,
                tx: client
            });
            if (!current || current.status !== 'ISSUED') {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_ISSUED });
            }
            const currentLatest = await deps.versionModel.findLatestIssued({
                proposalId: id,
                tx: client
            });
            if (!currentLatest || currentLatest.versionNumber !== versionNumber) {
                throw proposalError({
                    reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_LATEST_VERSION
                });
            }
            if (
                current.validUntil !== null &&
                isProposalPastValidity({ validUntil: current.validUntil, now })
            ) {
                throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_EXPIRED });
            }
            await deps.proposalModel.touchActivity({ id, at: now, tx: client });
        }
    });

    return mailer.send({
        actorId: actor.id,
        actorName: actor.name,
        replyTo,
        to,
        subject,
        bodyJson,
        locale: version.locale,
        attachment,
        idempotencyKey,
        versionId: version.id
    });
}
