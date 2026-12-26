/**
 * Record of the mails sent with `sendAppEmail` (HOS-3773): account verification, password
 * reset, conversations and newsletter confirmation. They go out directly, not through
 * `email_outbox`, so without this row nothing says whether they were sent.
 *
 * Several of them carry single-use links. Only the template key, the recipient, the
 * subject, the outcome and the provider message id are stored: never the body, its props,
 * a URL or the provider's error text.
 *
 * @module utils/app-email-log
 */

import type { SendEmailResult } from '@repo/email';
import { apiLogger } from './logger';

/** Longest subject `notification_log.subject` holds. */
const MAX_SUBJECT_LENGTH = 500;

/** Matches a URL, wherever it is. A subject can embed a listing name its owner typed. */
const URL_PATTERN = /(?:https?:\/\/|www\.)\S+/gi;

/** Input of {@link recordAppEmail}. */
export interface RecordAppEmailInput {
    /** Recipient address or addresses. */
    readonly to: string | readonly string[];
    /** Subject as sent, environment marker included. */
    readonly subject: string;
    /** Catalog key of the template. */
    readonly templateKey: string;
    /** What the provider call returned. */
    readonly result: SendEmailResult;
}

/**
 * Leaves one `notification_log` row per recipient of a `sendAppEmail` send.
 *
 * Never throws: the mail is already out (or already failed), so a failed record is only
 * logged, without the address.
 *
 * @param input - Recipients, decorated subject, template key and the send result.
 */
export async function recordAppEmail(input: RecordAppEmailInput): Promise<void> {
    const { to, subject, templateKey, result } = input;
    try {
        // Lazy: this module hangs off the auth and mailer graph, and a static import of the
        // models would close a cycle with it.
        const { notificationLogModel } = await import('@repo/db');
        await notificationLogModel.recordAppEmail({
            recipients: typeof to === 'string' ? [to] : to,
            templateKey,
            subject: subject.replace(URL_PATTERN, '[link]').slice(0, MAX_SUBJECT_LENGTH),
            status: result.skipped ? 'skipped' : result.success ? 'sent' : 'failed',
            errorCode: result.success ? null : (result.errorCode ?? 'unknown'),
            providerMessageId: result.messageId ?? null,
            at: new Date()
        });
    } catch (error) {
        apiLogger.error(
            { templateKey, error: error instanceof Error ? error.name : 'unknown error' },
            'Failed to record an app email in notification_log'
        );
    }
}
