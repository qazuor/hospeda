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

/** Provider response shape on success: `{ messageId }`. */
interface BrevoSendResponse {
    readonly messageId?: string;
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

    /**
     * `true` when the email provably did not leave: the provider answered with a
     * definitive refusal (HTTP 4xx except 408, 409 and 425) or the failure came
     * before the request, such as a rendering error. Absent for those three
     * statuses, a 5xx, a connection cut, an unreadable or truncated success body
     * and a timeout, where the email may have left (HOS-3315, AC-3.9).
     */
    readonly rejected?: true;
}

/**
 * 4xx statuses that do not prove the provider refused the email: a request
 * timeout (408), a conflict with another request (409) and a too-early replay
 * (425) (HOS-3315).
 */
const INCONCLUSIVE_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 409, 425]);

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

    let requestStarted = false;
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

        const payload = JSON.stringify(body);

        requestStarted = true;
        const response = await fetch(`${client.baseUrl}/smtp/email`, {
            method: 'POST',
            headers: {
                'api-key': client.apiKey,
                'content-type': 'application/json',
                accept: 'application/json'
            },
            body: payload,
            signal: AbortSignal.timeout(sendTimeoutMs)
        });

        if (!response.ok) {
            // Brevo returns JSON error bodies like
            // { "code": "invalid_parameter", "message": "..." }. Fall back
            // to the raw text when JSON parsing fails so we never lose detail.
            let detail: string;
            try {
                const errorJson = (await response.json()) as { message?: string };
                detail =
                    errorJson.message ?? `${response.status} ${response.statusText || 'error'}`;
            } catch {
                detail = `${response.status} ${response.statusText || 'error'}`;
            }
            logger.error('Failed to send:', detail);
            // A 4xx is a proven rejection (the email did not leave), except the
            // ones that say nothing about it; a 5xx is not (HOS-3315, AC-3.9).
            const rejected =
                response.status >= 400 &&
                response.status < 500 &&
                !INCONCLUSIVE_CLIENT_STATUSES.has(response.status);
            return { success: false, error: detail, ...(rejected ? { rejected: true } : {}) };
        }

        const data = (await response.json()) as BrevoSendResponse;
        return { success: true, ...(data.messageId ? { messageId: data.messageId } : {}) };
    } catch (err) {
        const isTimeout =
            err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        const message = isTimeout
            ? `Email send timed out after ${sendTimeoutMs}ms`
            : err instanceof Error
              ? err.message
              : 'Unknown error';
        logger.error('Failed to send:', message);
        return {
            success: false,
            error: message,
            ...(isTimeout ? { timedOut: true } : {}),
            ...(requestStarted ? {} : { rejected: true })
        };
    }
}
