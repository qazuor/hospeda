/**
 * @module direct-email/direct-email-attachment-send
 *
 * Sending a commercial proposal email with its stored PDF attached (HOS-3250,
 * spec section 13.2). It shares the mailer and the From resolution of the direct
 * email service, but never shares its replay: a proposal email is idempotent per
 * proposal, not per compose session.
 *
 * The send is synchronous and has no automatic retry or outbox, so a customer is
 * never sent the same proposal twice. The recipient row is reserved before the
 * provider call; a timeout leaves the reserved `pending` marker in place and
 * reads `unknown`, never `failed` (AC-3.9).
 */

import type {
    CommercialProposalSendsModel,
    DirectEmailMessageModel,
    DirectEmailRecipientModel,
    DirectEmailSuppressionModel
} from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalSendResult,
    DirectEmailAddressSchema,
    DirectEmailBodySchema,
    DirectEmailRecipientStatusEnum,
    DirectEmailSubjectSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import type { Actor, ServiceContext, ServiceLogger } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { proposalError } from '../commercial-proposal/commercial-proposal.errors.js';
import {
    PROPOSAL_SEND_SKIPPED_MARKER,
    resolveProposalSendStatus
} from '../commercial-proposal/proposal-send-status.js';
import type { DirectEmailMailerPort, DirectEmailMailOutcome } from './direct-email.ports.js';
import {
    buildDirectEmailFromName,
    DIRECT_EMAIL_RECORD_FAILED_ERROR,
    reserveRecipient
} from './direct-email-send.helpers.js';
import { generateDirectEmailOptOutToken } from './direct-email-token.helpers.js';

/** The one attachment of a proposal email, as the proposal service reads it. */
const attachmentSchema = z
    .object({
        filename: z.string().min(1),
        // Not `z.instanceof`: it would narrow the type to a non-shared buffer.
        content: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
        contentType: z.string().min(1)
    })
    .strict();

/** Input of the internal proposal send. The client never supplies it (AC-3.6). */
export const SendProposalEmailSchema = z
    .object({
        to: DirectEmailAddressSchema,
        subject: DirectEmailSubjectSchema,
        bodyJson: DirectEmailBodySchema,
        locale: z.enum(['es', 'en', 'pt']).optional(),
        attachment: attachmentSchema,
        idempotencyKey: z.string().uuid(),
        commercialProposalVersionId: z.string().uuid()
    })
    .strict();

/** Explicit dependencies of the proposal email delivery. */
export interface SendProposalEmailDeps {
    readonly messageModel: DirectEmailMessageModel;
    readonly recipientModel: DirectEmailRecipientModel;
    readonly suppressionModel: DirectEmailSuppressionModel;
    readonly sendsModel: CommercialProposalSendsModel;
    readonly mailer: DirectEmailMailerPort;
    readonly logger: ServiceLogger;
    readonly resolveFromEmail: () => string;
    readonly buildOptOutUrl: (token: string) => string;
}

/** Validated input and request context required to send a proposal email. */
export interface SendProposalEmailInput {
    readonly actor: Actor;
    readonly input: z.infer<typeof SendProposalEmailSchema>;
    readonly replyTo: string;
    readonly tx: ServiceContext['tx'];
}

/**
 * Canonical JSON text of a TipTap body, with object keys sorted recursively, so
 * the body stored in `jsonb` (whose key order Postgres normalizes) compares equal
 * to the body the caller resends.
 */
function canonicalize(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalize(item)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
        .join(',')}}`;
}

/**
 * The stored result of a proposal email already sent with this idempotency key.
 *
 * A message with no recipient row yet (the process died between the insert and
 * the reserve, or the winner of a race is still sending) reads `unknown`. A key
 * first used by a direct email, or reused with a different admin, version,
 * recipient, subject or message, is refused with `PROPOSAL_SEND_KEY_CONFLICT`.
 *
 * @param input - The models and what the caller asks to send
 * @returns The stored result, or `null` when the key is new
 * @throws {ServiceError} `PROPOSAL_SEND_KEY_CONFLICT` on any mismatch
 */
export async function findProposalSendReplay(input: {
    readonly messageModel: DirectEmailMessageModel;
    readonly recipientModel: DirectEmailRecipientModel;
    readonly idempotencyKey: string;
    readonly actorId: string;
    readonly versionId: string;
    readonly to: string;
    readonly subject: string;
    readonly bodyJson: unknown;
    readonly tx: ServiceContext['tx'];
}): Promise<CommercialProposalSendResult | null> {
    const existing = await input.messageModel.findByIdempotencyKey(input.idempotencyKey, input.tx);
    if (!existing) return null;
    if (
        existing.commercialProposalVersionId !== input.versionId ||
        existing.sentBy !== input.actorId ||
        existing.subject !== input.subject ||
        canonicalize(existing.bodyJson) !== canonicalize(input.bodyJson)
    ) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_SEND_KEY_CONFLICT });
    }
    const rows = await input.recipientModel.findByMessageId(existing.id, input.tx);
    if (rows.length === 0) return { status: 'unknown', error: null };
    if (rows[0]?.email !== input.to) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_SEND_KEY_CONFLICT });
    }
    return sendResultFromRow(rows[0]);
}

/** Maps a stored recipient row to the send result of an idempotent replay. */
function sendResultFromRow(row: {
    readonly status: DirectEmailRecipientStatusEnum;
    readonly errorMessage: string | null;
}): CommercialProposalSendResult {
    const status = resolveProposalSendStatus({
        status: row.status,
        errorMessage: row.errorMessage
    });
    switch (status) {
        case 'sent':
        case 'delivered':
        case 'opened':
        case 'bounced':
            return { status: 'sent', error: null };
        case 'failed':
            return { status: 'failed', error: row.errorMessage };
        case 'suppressed':
            return { status: 'suppressed', error: null };
        case 'skipped':
            return { status: 'skipped', error: null };
        case 'unknown':
            return { status: 'unknown', error: null };
    }
}

/** One stored result of a proposal send. */
type ProposalRecipientResult =
    | { readonly status: 'sent'; readonly providerMessageId?: string | null }
    | { readonly status: 'failed'; readonly error: string }
    | { readonly status: 'skipped' }
    | { readonly status: 'suppressed' };

/**
 * Writes the final state of the recipient row of a proposal send. A `skipped`
 * send stores `failed` with {@link PROPOSAL_SEND_SKIPPED_MARKER}, which the
 * history reads as `skipped`. A failed write is logged, never thrown: the mail
 * already left.
 */
async function recordProposalRecipient(input: {
    readonly recipientModel: DirectEmailRecipientModel;
    readonly logger: ServiceLogger;
    readonly messageId: string;
    readonly email: string;
    readonly result: ProposalRecipientResult;
    readonly optOutToken: string;
    readonly reserved: boolean;
    readonly tx: ServiceContext['tx'];
}): Promise<void> {
    const status: DirectEmailRecipientStatusEnum =
        input.result.status === 'sent'
            ? DirectEmailRecipientStatusEnum.SENT
            : input.result.status === 'suppressed'
              ? DirectEmailRecipientStatusEnum.SUPPRESSED
              : DirectEmailRecipientStatusEnum.FAILED;
    const fields = {
        status,
        providerMessageId:
            input.result.status === 'sent' ? (input.result.providerMessageId ?? null) : null,
        errorMessage:
            input.result.status === 'failed'
                ? input.result.error
                : input.result.status === 'skipped'
                  ? PROPOSAL_SEND_SKIPPED_MARKER
                  : null,
        sentAt: input.result.status === 'sent' ? new Date() : null
    };
    try {
        if (input.reserved) {
            await input.recipientModel.update({ optOutToken: input.optOutToken }, fields, input.tx);
        } else {
            await input.recipientModel.create(
                {
                    messageId: input.messageId,
                    email: input.email,
                    optOutToken: input.optOutToken,
                    ...fields,
                    deliveredAt: null,
                    openedAt: null,
                    bouncedAt: null
                },
                input.tx
            );
        }
    } catch (error) {
        input.logger.error(
            `Failed to record proposal email recipient (message ${input.messageId}, status ${input.result.status}): ${
                error instanceof Error ? error.message : String(error)
            }`
        );
    }
}

/**
 * Sends one proposal email to one recipient and records its outcome.
 *
 * The message row is inserted with `ON CONFLICT DO NOTHING` on the key, and the
 * loser of the race reads the winner's row. The recipient is reserved before the
 * provider call, so a crash or a timeout leaves a `pending` row that reads
 * `unknown` (AC-3.9). A suppressed address is recorded without calling the
 * mailer; a non-production allowlist skip stores `recipient_not_allowlisted` and
 * reads `skipped` (AC-3.10).
 *
 * @param deps - Models and external capabilities used by delivery
 * @param input - Validated message, actor, sender email and transaction
 * @returns The stored result, one of `sent`, `failed`, `suppressed`, `skipped` or `unknown`
 */
export async function sendProposalEmail(
    deps: SendProposalEmailDeps,
    input: SendProposalEmailInput
): Promise<CommercialProposalSendResult> {
    const { actor, input: message, replyTo, tx } = input;
    const {
        to,
        subject,
        bodyJson,
        locale,
        attachment,
        idempotencyKey,
        commercialProposalVersionId
    } = message;
    const replayArgs = {
        messageModel: deps.messageModel,
        recipientModel: deps.recipientModel,
        idempotencyKey,
        actorId: actor.id,
        versionId: commercialProposalVersionId,
        to,
        subject,
        bodyJson,
        tx
    };
    const replayed = await findProposalSendReplay(replayArgs);
    if (replayed) return replayed;

    const fromEmail = deps.resolveFromEmail();
    const fromName = buildDirectEmailFromName(actor.name);

    const messageId = await deps.sendsModel.insertProposalMessage({
        values: {
            subject,
            bodyJson,
            sentBy: actor.id,
            fromEmail,
            replyToEmail: replyTo,
            idempotencyKey,
            commercialProposalVersionId
        },
        tx
    });
    if (messageId === null) {
        // Two requests with the same key raced: the loser replays the winner.
        const raced = await findProposalSendReplay(replayArgs);
        if (raced) return raced;
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Proposal email key collision: the winner message could not be read.'
        );
    }

    const suppressed = await deps.suppressionModel.findSuppressedEmails([to], tx);
    if (suppressed.length > 0) {
        await recordProposalRecipient({
            recipientModel: deps.recipientModel,
            logger: deps.logger,
            messageId,
            email: to,
            result: { status: 'suppressed' },
            optOutToken: generateDirectEmailOptOutToken(),
            reserved: false,
            tx
        });
        return { status: 'suppressed', error: null };
    }

    const optOutToken = generateDirectEmailOptOutToken();
    const reserved = await reserveRecipient({
        recipientModel: deps.recipientModel,
        logger: deps.logger,
        messageId,
        email: to,
        optOutToken,
        tx
    });
    if (!reserved) {
        await recordProposalRecipient({
            recipientModel: deps.recipientModel,
            logger: deps.logger,
            messageId,
            email: to,
            result: { status: 'failed', error: DIRECT_EMAIL_RECORD_FAILED_ERROR },
            optOutToken,
            reserved: false,
            tx
        });
        return { status: 'failed', error: DIRECT_EMAIL_RECORD_FAILED_ERROR };
    }

    let outcome: DirectEmailMailOutcome;
    try {
        outcome = await deps.mailer.send({
            to,
            subject,
            bodyJson,
            optOutUrl: deps.buildOptOutUrl(optOutToken),
            isTest: false,
            locale,
            fromEmail,
            fromName,
            replyTo,
            attachments: [attachment]
        });
    } catch (error) {
        // The mailer throws only while it builds the email, before any request
        // (see `DirectEmailMailerPort.send`): the email did not leave.
        outcome = {
            success: false,
            error: error instanceof Error ? error.message : String(error),
            failure: 'rejected'
        };
    }

    if (outcome.timedOut) {
        // The reserved `pending` marker stays: the email may have left (AC-3.9).
        return { status: 'unknown', error: null };
    }
    if (outcome.skipped) {
        await recordProposalRecipient({
            recipientModel: deps.recipientModel,
            logger: deps.logger,
            messageId,
            email: to,
            result: { status: 'skipped' },
            optOutToken,
            reserved: true,
            tx
        });
        return { status: 'skipped', error: null };
    }
    if (!outcome.success && outcome.failure !== 'rejected' && outcome.failure !== 'rate_limited') {
        // `uncertain`, or a mailer that does not say: the provider may have accepted
        // the email, so it is `unknown`, never `failed`, and the reserved `pending`
        // marker stays (AC-3.9).
        return { status: 'unknown', error: null };
    }
    if (!outcome.success) {
        const error = outcome.error ?? 'Unknown provider error';
        await recordProposalRecipient({
            recipientModel: deps.recipientModel,
            logger: deps.logger,
            messageId,
            email: to,
            result: { status: 'failed', error },
            optOutToken,
            reserved: true,
            tx
        });
        return { status: 'failed', error };
    }
    await recordProposalRecipient({
        recipientModel: deps.recipientModel,
        logger: deps.logger,
        messageId,
        email: to,
        result: { status: 'sent', providerMessageId: outcome.messageId },
        optOutToken,
        reserved: true,
        tx
    });
    return { status: 'sent', error: null };
}
