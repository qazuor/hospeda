/**
 * @module direct-email-send.helpers
 *
 * Send-side helpers of the direct email message service (HOS-2685): the per-recipient
 * mailer call, the batch deadline constants and the replay mapping of an idempotent send.
 */

import type { DirectEmailMessageModel, DirectEmailRecipientModel } from '@repo/db';
import type { DirectEmailRecipientRow, SendDirectEmailResponse } from '@repo/schemas';
import { DirectEmailRecipientStatusEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor, ServiceContext } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import type { DirectEmailMailerPort } from './direct-email.ports.js';
import { generateDirectEmailOptOutToken } from './direct-email-token.helpers.js';

/** Recipient row status written for each send result. */
const RECIPIENT_STATUS_BY_RESULT = {
    sent: DirectEmailRecipientStatusEnum.SENT,
    failed: DirectEmailRecipientStatusEnum.FAILED,
    suppressed: DirectEmailRecipientStatusEnum.SUPPRESSED
} as const;

/**
 * Send result reported for each stored status. The `Record` makes a new status a compile
 * error here instead of a mail reported as sent. Rows the webhook already advanced
 * (`delivered`, `opened`, `bounced`) were all sent; `pending`, `sending` and `not_sent` are
 * not confirmed as sent.
 */
const REPLAY_RESULT_BY_STATUS: Readonly<
    Record<DirectEmailRecipientStatusEnum, SendDirectEmailResponse['results'][number]['status']>
> = {
    [DirectEmailRecipientStatusEnum.SENT]: 'sent',
    [DirectEmailRecipientStatusEnum.DELIVERED]: 'sent',
    [DirectEmailRecipientStatusEnum.OPENED]: 'sent',
    [DirectEmailRecipientStatusEnum.BOUNCED]: 'sent',
    [DirectEmailRecipientStatusEnum.FAILED]: 'failed',
    [DirectEmailRecipientStatusEnum.PENDING]: 'failed',
    [DirectEmailRecipientStatusEnum.SENDING]: 'failed',
    [DirectEmailRecipientStatusEnum.NOT_SENT]: 'failed',
    [DirectEmailRecipientStatusEnum.SUPPRESSED]: 'suppressed'
};

/** Statuses that are not an outcome: without an error text, the status itself is reported. */
const UNCONFIRMED_STATUSES: ReadonlySet<DirectEmailRecipientStatusEnum> = new Set([
    DirectEmailRecipientStatusEnum.PENDING,
    DirectEmailRecipientStatusEnum.SENDING,
    DirectEmailRecipientStatusEnum.NOT_SENT
]);

/**
 * Wall-clock budget of one send batch. The admin request has to answer before the proxy
 * cuts it (about 100 s), so past this point no new recipient is started.
 */
export const DIRECT_EMAIL_BATCH_DEADLINE_MS = 75_000;

/** `error` recorded on the recipients the batch deadline left unsent. */
export const DIRECT_EMAIL_TIMEOUT_ERROR = 'timeout';

/** One entry of the per-recipient results of a send. */
export type DirectEmailSendResultRow = SendDirectEmailResponse['results'][number];

/**
 * Display name of the sender: `<first name> de Hospeda`, or `Hospeda` when the admin has
 * no name on file.
 *
 * @param name - The actor's display name
 * @returns The From display name, before any environment marker
 */
export function buildDirectEmailFromName(name: string | undefined): string {
    const first = name?.trim().split(/\s+/)[0];
    return first ? `${first} de Hospeda` : 'Hospeda';
}

/**
 * The admin's own address, required as Reply-To.
 *
 * @param actor - The sending admin
 * @returns The address, trimmed and lowercased
 * @throws {ServiceError} VALIDATION_ERROR when the admin has no address on file
 */
export function requireDirectEmailSenderEmail(actor: Actor): string {
    const email = actor.email?.trim().toLowerCase();
    if (!email) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The sending admin has no email on file.',
            undefined,
            'DIRECT_EMAIL_SENDER_EMAIL_MISSING'
        );
    }
    return email;
}

/**
 * Sends to one recipient; a throwing mailer counts as a failed send.
 *
 * @param input - Mailer, recipient, content and sender
 * @returns `sent` with the provider message id, or `failed` with the provider error
 */
export async function sendToOneRecipient(input: {
    readonly mailer: DirectEmailMailerPort;
    readonly email: string;
    readonly subject: string;
    readonly bodyJson: Parameters<DirectEmailMailerPort['send']>[0]['bodyJson'];
    readonly optOutUrl: string;
    readonly fromEmail: string;
    readonly fromName: string;
    readonly replyTo: string;
}): Promise<DirectEmailSendResultRow> {
    const { mailer, email } = input;
    try {
        const outcome = await mailer.send({
            to: email,
            subject: input.subject,
            bodyJson: input.bodyJson,
            optOutUrl: input.optOutUrl,
            isTest: false,
            fromEmail: input.fromEmail,
            fromName: input.fromName,
            replyTo: input.replyTo
        });
        if (outcome.success) {
            return {
                email,
                status: 'sent',
                providerMessageId: outcome.messageId ?? null,
                error: null
            };
        }
        return {
            email,
            status: 'failed',
            providerMessageId: null,
            error: outcome.error ?? 'Unknown provider error'
        };
    } catch (error) {
        return {
            email,
            status: 'failed',
            providerMessageId: null,
            error: error instanceof Error ? error.message : String(error)
        };
    }
}

/**
 * Rebuilds the per-recipient results of a stored message, for an idempotent replay.
 * Each status is translated by {@link REPLAY_RESULT_BY_STATUS}.
 *
 * @param rows - The message's recipient rows
 * @returns The results in the shape of the original response
 */
export function replayResultsFromRows(
    rows: readonly DirectEmailRecipientRow[]
): SendDirectEmailResponse['results'] {
    return rows.map((row) => ({
        email: row.email,
        status: REPLAY_RESULT_BY_STATUS[row.status],
        providerMessageId: row.providerMessageId,
        error: row.errorMessage ?? (UNCONFIRMED_STATUSES.has(row.status) ? row.status : null)
    }));
}

/**
 * The stored result of a message already sent by hand with this idempotency key. The key of
 * a group send is refused before its recipients are read: there can be thousands of them.
 *
 * @param input.idempotencyKey - Client UUID of the compose session
 * @param input.actorId - The sending admin; a key owned by another admin is refused
 * @returns The original response shape, or `null` when the key is new
 * @throws {ServiceError} ALREADY_EXISTS when another admin or a group send owns the key
 */
export async function findReplay(input: {
    readonly messageModel: DirectEmailMessageModel;
    readonly recipientModel: DirectEmailRecipientModel;
    readonly idempotencyKey: string;
    readonly actorId: string;
    readonly tx: ServiceContext['tx'];
}): Promise<SendDirectEmailResponse | null> {
    const existing = await input.messageModel.findByIdempotencyKey(input.idempotencyKey, input.tx);
    if (!existing) return null;
    // A key first used by a proposal email never replays as a direct email: the
    // two paths must not answer each other (HOS-3315, AC-3.2).
    if (existing.commercialProposalVersionId !== null) {
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'That send key belongs to a commercial proposal email.',
            undefined,
            'DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT'
        );
    }
    if (existing.sentBy !== input.actorId || existing.segmentKey) {
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'That send key belongs to another message.',
            undefined,
            'DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT'
        );
    }
    const rows = await input.recipientModel.findByMessageId(existing.id, input.tx);
    return { messageId: existing.id, results: replayResultsFromRows(rows) };
}

/** `error_message` of a recipient row reserved before its send (no `pending` status exists). */
export const DIRECT_EMAIL_PENDING_MARKER = 'pending';

/** `error` reported for a recipient whose row could not be reserved, so it was never sent. */
export const DIRECT_EMAIL_RECORD_FAILED_ERROR = 'record_failed';

/**
 * Reserves the recipient row, with its opt-out token, BEFORE the email is sent. The row
 * starts as `failed` / `pending` (the enum has no pending status): if the process dies
 * mid-send the row still says "not confirmed sent" and its link still resolves.
 *
 * @param input - Message id, address and the token that goes into the email
 * @returns `true` when the row exists; `false` when the insert failed (do not send)
 */
export async function reserveRecipient(input: {
    readonly recipientModel: DirectEmailRecipientModel;
    readonly logger: { error(message: string): void };
    readonly messageId: string;
    readonly email: string;
    readonly optOutToken: string;
    readonly tx: ServiceContext['tx'];
}): Promise<boolean> {
    try {
        await input.recipientModel.create(
            {
                messageId: input.messageId,
                email: input.email,
                optOutToken: input.optOutToken,
                status: DirectEmailRecipientStatusEnum.FAILED,
                providerMessageId: null,
                errorMessage: DIRECT_EMAIL_PENDING_MARKER,
                sentAt: null,
                deliveredAt: null,
                openedAt: null,
                bouncedAt: null
            },
            input.tx
        );
        return true;
    } catch (error) {
        input.logger.error(
            `Failed to reserve direct email recipient (message ${input.messageId}): ${
                error instanceof Error ? error.message : String(error)
            }`
        );
        return false;
    }
}

/**
 * Writes the final state of a recipient row: an update of the reserved row, or an insert
 * for outcomes that never reserved one (suppressed, timeout). A failed write is logged,
 * never thrown: the mail already left (or was skipped), the remaining recipients must
 * still be processed, and a reserved row keeps its token so the opt-out link still works.
 *
 * @param input - Message id, the send result, the token and whether a row was reserved
 */
export async function recordRecipient(input: {
    readonly recipientModel: DirectEmailRecipientModel;
    readonly logger: { error(message: string): void };
    readonly messageId: string;
    readonly result: DirectEmailSendResultRow;
    readonly optOutToken: string;
    readonly reserved: boolean;
    readonly tx: ServiceContext['tx'];
}): Promise<void> {
    const { messageId, result, optOutToken } = input;
    const fields = {
        status: RECIPIENT_STATUS_BY_RESULT[result.status],
        providerMessageId: result.providerMessageId,
        errorMessage: result.error,
        sentAt: result.status === 'sent' ? new Date() : null
    };
    try {
        if (input.reserved) {
            await input.recipientModel.update({ optOutToken }, fields, input.tx);
        } else {
            await input.recipientModel.create(
                {
                    messageId,
                    email: result.email,
                    optOutToken,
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
            `Failed to record direct email recipient (message ${messageId}, status ${result.status}): ${
                error instanceof Error ? error.message : String(error)
            }`
        );
    }
}

/**
 * Sends to every recipient in request order and records each outcome as it happens.
 *
 * Suppressed addresses are skipped and reported. Once `startedAt` is
 * {@link DIRECT_EMAIL_BATCH_DEADLINE_MS} behind the clock no new send starts: the rest are
 * reported `failed` with error `timeout`. Each recipient gets its own opt-out token, and its
 * row is reserved before the send.
 *
 * @param input - Recipients, content, sender, clock and the recording callback
 * @returns One result per recipient, in request order
 */
export async function sendRecipientsInOrder(input: {
    readonly recipients: readonly string[];
    readonly suppressed: ReadonlySet<string>;
    readonly mailer: DirectEmailMailerPort;
    readonly subject: string;
    readonly bodyJson: Parameters<DirectEmailMailerPort['send']>[0]['bodyJson'];
    readonly fromEmail: string;
    readonly fromName: string;
    readonly replyTo: string;
    readonly optOutUrlFor: (token: string) => string;
    readonly now: () => number;
    readonly startedAt: number;
    /** Reserves the recipient row before its send; `false` means it could not (do not send). */
    readonly reserve: (row: {
        readonly email: string;
        readonly optOutToken: string;
    }) => Promise<boolean>;
    readonly record: (row: {
        readonly result: DirectEmailSendResultRow;
        readonly optOutToken: string;
        readonly reserved: boolean;
    }) => Promise<void>;
}): Promise<SendDirectEmailResponse['results']> {
    const results: DirectEmailSendResultRow[] = [];
    for (const email of input.recipients) {
        const optOutToken = generateDirectEmailOptOutToken();
        let result: DirectEmailSendResultRow;
        let reserved = false;
        if (input.suppressed.has(email)) {
            result = { email, status: 'suppressed', providerMessageId: null, error: null };
        } else if (input.now() - input.startedAt >= DIRECT_EMAIL_BATCH_DEADLINE_MS) {
            result = {
                email,
                status: 'failed',
                providerMessageId: null,
                error: DIRECT_EMAIL_TIMEOUT_ERROR
            };
        } else {
            // No row means no working opt-out link: never send without one.
            reserved = await input.reserve({ email, optOutToken });
            result = reserved
                ? await sendToOneRecipient({
                      mailer: input.mailer,
                      email,
                      subject: input.subject,
                      bodyJson: input.bodyJson,
                      optOutUrl: input.optOutUrlFor(optOutToken),
                      fromEmail: input.fromEmail,
                      fromName: input.fromName,
                      replyTo: input.replyTo
                  })
                : {
                      email,
                      status: 'failed',
                      providerMessageId: null,
                      error: DIRECT_EMAIL_RECORD_FAILED_ERROR
                  };
        }
        results.push(result);
        await input.record({ result, optOutToken, reserved });
    }
    return results;
}
