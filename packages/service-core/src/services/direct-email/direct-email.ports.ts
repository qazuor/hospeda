/**
 * @module direct-email.ports
 *
 * Ports of the direct email message service (HOS-2685). The service never imports the
 * email transport or the template package: the host app injects them, so unit tests
 * send nothing.
 */

import type { TiptapDocument } from '@repo/schemas';

/** What the mailer needs to render the final HTML of one email. */
export interface DirectEmailRenderInput {
    /** Subject as the recipient will read it (already prefixed `[PRUEBA]` for a test). */
    readonly subject: string;
    /** TipTap document. The mailer sanitises it. */
    readonly bodyJson: TiptapDocument;
    /** Opt-out URL of the recipient. */
    readonly optOutUrl: string;
    /** `true` adds the test banner. */
    readonly isTest: boolean;
    /** Language of the email layout and opt-out line. Defaults to Spanish. */
    readonly locale?: 'es' | 'en' | 'pt';
}

/** What the mailer needs to send one email to one recipient. */
export interface DirectEmailMailInput extends DirectEmailRenderInput {
    readonly to: string;
    /** From address (already resolved: the direct email sender or the fallback). */
    readonly fromEmail: string;
    /** From display name, before any environment marker: `<admin first name> de Hospeda`. */
    readonly fromName: string;
    /** Reply-To: the sending admin's own address. */
    readonly replyTo: string;
    /** Files to attach to the email. */
    readonly attachments?: readonly {
        readonly filename: string;
        readonly content: Uint8Array;
        readonly contentType: string;
    }[];
}

/** Provider outcome of one send. Never throws: failures come back as `success: false`. */
export interface DirectEmailMailOutcome {
    readonly success: boolean;
    /** Provider message id on success. */
    readonly messageId?: string;
    /** Provider error on failure. */
    readonly error?: string;
    /** `true` when the recipient allowlist handled the message without sending it. */
    readonly skipped?: boolean;
    /** `true` when the provider request exceeded its effective timeout. */
    readonly timedOut?: true;
    /**
     * `true` when the email provably did not leave: a definitive refusal of the
     * provider (HTTP 4xx except 408, 409 and 425) or a failure before the request.
     * Absent when it may have left: those three statuses, a 5xx, a connection cut,
     * an unreadable or truncated success body and a timeout (HOS-3315, AC-3.9).
     */
    readonly rejected?: true;
}

/** Renders and sends direct emails. In production: the Brevo sender of `apps/api`. */
export interface DirectEmailMailerPort {
    /**
     * Renders the exact HTML a recipient would get.
     *
     * @param input - Subject, body, opt-out URL and test flag
     * @returns The full HTML document
     */
    renderHtml(input: DirectEmailRenderInput): Promise<string>;

    /**
     * Sends one message to one recipient. Every outcome of the provider call is
     * returned; it throws only while building the email, before any request.
     *
     * @param input - Recipient, sender, subject and body
     * @returns The provider outcome
     */
    send(input: DirectEmailMailInput): Promise<DirectEmailMailOutcome>;
}
