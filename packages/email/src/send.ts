import { createLogger } from '@repo/logger';
import type { ReactElement } from 'react';
import type { EmailAttribution } from './attribution.js';
import type { EmailClient } from './client.js';
import { partitionRecipients, resolveRecipientAllowlist } from './recipient-allowlist.js';
import { renderEmailBodies } from './render.js';
import { buildEmailTemplateTag } from './template-tag.js';
import type { EmailLayoutContextValue } from './templates/email-layout-context.js';

const logger = createLogger('email');

/**
 * Default sender used when the caller does not specify one. The address must
 * belong to a domain authenticated in the email provider (Brevo) — otherwise
 * delivery fails or lands in spam.
 */
const DEFAULT_FROM_EMAIL = 'noreply@hospeda.com.ar';
const DEFAULT_FROM_NAME = 'Hospeda';

/**
 * Hard timeout for the outbound Brevo `fetch` call, in milliseconds. Kept as a
 * module constant (no env var) so callers never hold a DB transaction or
 * advisory lock open indefinitely while waiting on the provider — see
 * `apps/api/src/cron/jobs/conversation-notification.job.ts` for the caller
 * that motivated this (HOS-112).
 */
const SEND_TIMEOUT_MS = 10_000;
const SEND_WITH_ATTACHMENTS_TIMEOUT_MS = 30_000;

/** Matches an email address, plain or percent-encoded, inside free text. */
const EMAIL_ADDRESS_PATTERN = /[^\s<>"'(),;:=]+(?:@|%40)[^\s<>"'(),;:]+/gi;

/**
 * Hides the addresses in a provider or exception text: callers log and store the returned
 * error, and a refusal often quotes the recipient.
 */
function hideEmailAddresses(text: string): string {
    return text.replace(EMAIL_ADDRESS_PATTERN, '[email]');
}

/**
 * Reads the message id of a 2xx answer. Brevo confirms a message with `{ messageId }`, so an
 * answer without a usable one confirms nothing.
 */
function readMessageId(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null || !('messageId' in body)) return undefined;
    const { messageId } = body;
    return typeof messageId === 'string' && messageId.trim() !== '' ? messageId : undefined;
}

/**
 * Input parameters for sending an email.
 */
export interface SendEmailInput {
    /**
     * Configured email client instance (dependency-injected).
     */
    readonly client: EmailClient;

    /**
     * Recipient email address(es).
     * Can be a single email or array of emails.
     */
    readonly to: string | readonly string[];

    /**
     * Email subject line.
     */
    readonly subject: string;

    /**
     * React Email component to render as email body. The component is
     * rendered to HTML at send time.
     */
    readonly react: ReactElement;

    /**
     * Who the email is attributed to: UTMs on links to our web domain
     * (HOS-2359). Transactional sends pass their email catalog key
     * (`auth.reset-password`, `conversation.<id>`, ...).
     */
    readonly attribution: EmailAttribution;

    /**
     * Per-send data for the user layout (HOS-2565 PR-4): illustration, related help
     * articles and the recipient's verticals. Omitted: an empty context.
     */
    readonly layout?: EmailLayoutContextValue;

    /**
     * Sender email address. Must be on a domain authenticated in the email
     * provider. Defaults to `noreply@hospeda.com.ar`.
     */
    readonly fromEmail?: string;

    /**
     * Sender display name. Defaults to `Hospeda`.
     */
    readonly fromName?: string;

    /**
     * Reply-to email address. When omitted, replies go to the sender address.
     */
    readonly replyTo?: string;

    /**
     * Files to attach to the email. Contents are encoded as base64 immediately
     * before the provider request; filenames and contents are never logged.
     */
    readonly attachments?: readonly {
        readonly filename: string;
        readonly content: Uint8Array;
        readonly contentType: string;
    }[];
}

/**
 * Why a send failed, as a closed code that is safe to store (HOS-3773). `error` is the
 * provider's own text and can carry links or addresses.
 *
 * - `provider_rejected`: the provider answered and refused the mail.
 * - `provider_timeout`: the provider did not answer in time.
 * - `not_configured`: the provider refused our API key (HTTP 401).
 * - `unknown`: anything else (network, rendering).
 */
export type SendEmailErrorCode =
    | 'provider_rejected'
    | 'provider_timeout'
    | 'not_configured'
    | 'unknown';

/**
 * What a failed send proves about the message (HOS-3834):
 * - `rejected`: it was not sent. The provider refused it (4xx, except the ones below), or the
 *   failure happened before the provider was called.
 * - `rate_limited`: it was not sent. The provider asked to wait (429); it can be retried.
 * - `uncertain`: nobody knows. A 5xx, a 408, 409 or 425, a timeout, a network error or a 2xx without a
 *   message id do not prove the provider did not take it, so a retry may send it twice.
 */
export type SendEmailFailure = 'rejected' | 'rate_limited' | 'uncertain';

/**
 * 4xx statuses that do not prove the provider refused the message: a request timeout (408),
 * a conflict with another request (409) and a too-early replay (425) (HOS-3315).
 */
const INCONCLUSIVE_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 409, 425]);

/** Classifies the HTTP status of a provider answer that is not a success. */
function failureOfStatus(status: number): SendEmailFailure {
    if (status === 429) return 'rate_limited';
    if (INCONCLUSIVE_CLIENT_STATUSES.has(status)) return 'uncertain';
    return status >= 400 && status < 500 ? 'rejected' : 'uncertain';
}

/**
 * Result of sending an email operation.
 */
export interface SendEmailResult {
    /**
     * Whether the email was accepted by the provider.
     */
    readonly success: boolean;

    /**
     * Provider-assigned message ID (on success). Format depends on the
     * provider; Brevo emits an RFC-2822 Message-Id like
     * `<202401151234.abc123@smtp-relay.brevo.com>`.
     */
    readonly messageId?: string;

    /**
     * Error message (on failure).
     */
    readonly error?: string;

    /** Closed code of the failure (on failure). Store this one, never {@link error}. */
    readonly errorCode?: SendEmailErrorCode;

    /** On failure, whether the message may have been sent. See {@link SendEmailFailure}. */
    readonly failure?: SendEmailFailure;

    /**
     * `true` on an `uncertain` failure where the provider answered 2xx but gave no message ID.
     * It most likely took the message, so a job that retries on its own must not send it again.
     */
    readonly unconfirmed?: true;

    /**
     * `true` when the recipient allowlist dropped every recipient, so nothing
     * was sent. A handled outcome: `success` is `true`, there is no message ID,
     * and callers must not retry.
     */
    readonly skipped?: boolean;

    /**
     * `true` when the provider request failed because its effective timeout
     * elapsed. Present only for `TimeoutError` and `AbortError` failures.
     */
    readonly timedOut?: true;
}

/**
 * Send an email through the configured provider.
 *
 * The function never throws: provider failures, network errors and rendering
 * errors are caught and surfaced via the `success`/`error` fields of the
 * result. Callers are expected to log/branch on the result rather than wrap
 * the call in try/catch.
 *
 * The outbound HTTP call is bounded by an `AbortSignal.timeout`: 10 seconds
 * without attachments and 30 seconds with at least one attachment. A provider
 * that never responds surfaces as a normal failure result (`success: false`)
 * instead of hanging the caller — important for callers that must not hold
 * external I/O open indefinitely (e.g. a cron job dispatching outside a DB
 * transaction/advisory lock).
 *
 * @param input - Email configuration (to, subject, react component, etc.)
 * @returns Result object with success status and message ID or error
 *
 * @example
 * ```ts
 * const result = await sendEmail({
 *   client,
 *   to: 'user@example.com',
 *   subject: 'Verify your email',
 *   react: VerifyEmailTemplate({ name, verificationUrl }),
 *   attribution: { medium: 'transactional', templateKey: 'auth.verify-email' }
 * });
 *
 * if (!result.success) {
 *   logger.error('Failed to send email:', result.error);
 * }
 * ```
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const {
        client,
        to,
        subject,
        react,
        attribution,
        layout,
        fromEmail = DEFAULT_FROM_EMAIL,
        fromName = DEFAULT_FROM_NAME,
        replyTo,
        attachments
    } = input;
    const sendTimeoutMs =
        attachments && attachments.length > 0 ? SEND_WITH_ATTACHMENTS_TIMEOUT_MS : SEND_TIMEOUT_MS;

    // Recipient allowlist (HOS-2751): enforced before rendering or any provider call.
    const { allowed } = partitionRecipients({
        emails: Array.isArray(to) ? to : [to],
        allowlist: resolveRecipientAllowlist({ override: client.recipientAllowlist })
    });
    if (allowed.length === 0) {
        return { success: true, skipped: true };
    }

    let providerCalled = false;
    try {
        // HOS-2107: send a text/plain alternative rendered from the same component.
        // HTML-only mail is flagged by spam filters (MIME_HTML_ONLY) and is
        // unreadable in text clients; Brevo takes the plain part as `textContent`.
        const { html: htmlContent, text: textContent } = await renderEmailBodies({
            react,
            attribution,
            ...(layout ? { layout } : {})
        });

        const recipients = allowed.map((email) => ({ email }));

        const body: Record<string, unknown> = {
            sender: { email: fromEmail, name: fromName },
            to: recipients,
            subject,
            htmlContent,
            textContent
        };
        if (replyTo) {
            body.replyTo = { email: replyTo };
        }
        if (attachments && attachments.length > 0) {
            body.attachment = attachments.map(({ filename, content }) => ({
                name: filename,
                content: Buffer.from(content).toString('base64')
            }));
        }
        // HOS-2583: Brevo echoes the tags in its `opened` webhook, which is how an open is
        // attributed to a template. `attribution` is required, so no caller can omit the key.
        if (attribution.medium === 'transactional') {
            body.tags = [buildEmailTemplateTag({ templateKey: attribution.templateKey })];
        }

        providerCalled = true;
        const response = await fetch(`${client.baseUrl}/smtp/email`, {
            method: 'POST',
            headers: {
                'api-key': client.apiKey,
                'content-type': 'application/json',
                accept: 'application/json'
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(sendTimeoutMs)
        });

        if (!response.ok) {
            // Brevo returns JSON error bodies like
            // { "code": "invalid_parameter", "message": "..." }. Fall back
            // to the raw text when JSON parsing fails so we never lose detail.
            let detail: string;
            try {
                const errorJson = (await response.json()) as { message?: unknown };
                detail =
                    typeof errorJson.message === 'string'
                        ? errorJson.message
                        : `${response.status} ${response.statusText || 'error'}`;
            } catch {
                detail = `${response.status} ${response.statusText || 'error'}`;
            }
            // Only the status: the text can quote the recipient (HOS-3834).
            logger.error('Failed to send:', `HTTP ${response.status}`);
            return {
                success: false,
                error: hideEmailAddresses(detail),
                failure: failureOfStatus(response.status),
                errorCode: response.status === 401 ? 'not_configured' : 'provider_rejected'
            };
        }

        const messageId = readMessageId(await response.json());
        if (!messageId) {
            const error = `HTTP ${response.status} without a message id`;
            logger.error('Failed to send:', error);
            return {
                success: false,
                error,
                failure: 'uncertain',
                errorCode: 'unknown',
                unconfirmed: true
            };
        }
        return { success: true, messageId };
    } catch (err) {
        const isTimeout =
            err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        const message = isTimeout
            ? `Email send timed out after ${sendTimeoutMs}ms`
            : err instanceof Error
              ? err.message
              : 'Unknown error';
        logger.error(
            'Failed to send:',
            isTimeout ? message : err instanceof Error ? err.name : 'Unknown error'
        );
        return {
            success: false,
            error: hideEmailAddresses(message),
            failure: providerCalled ? 'uncertain' : 'rejected',
            errorCode: isTimeout ? 'provider_timeout' : 'unknown',
            ...(isTimeout ? { timedOut: true } : {})
        };
    }
}
