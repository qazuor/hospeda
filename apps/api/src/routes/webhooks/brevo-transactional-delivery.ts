/**
 * @file webhooks/brevo-transactional-delivery.ts
 *
 * Brevo delivery notices of every transactional mail (HOS-3775): each notice
 * becomes one `mail_delivery_event` row, joined to the send by provider message
 * id and recipient. The outgoing-mail list reads the last one to name the mail's
 * state.
 *
 * A notice can arrive before we save the id of a direct email, so once it is stored
 * the direct email reader looks for its recipient again (HOS-3824).
 *
 * Kept out of `brevo.ts` so that handler stays under the file-size limit.
 *
 * The provider's free-text reason can carry links, addresses or codes: it is
 * turned into one of our own codes before it is stored and it is never logged.
 */

import {
    type MailDeliveryEventKind,
    type MailDeliveryReason,
    mailDeliveryEventModel
} from '@repo/db';
import { z } from 'zod';
import { apiLogger } from '../../utils/logger';
import { recordDirectEmailEvent } from './brevo-direct-email';

/** Brevo notice names that record a row, with `complained` stored as `spam`. */
const EVENT_BY_BREVO_NAME: Readonly<Record<string, MailDeliveryEventKind>> = {
    delivered: 'delivered',
    deferred: 'deferred',
    soft_bounce: 'soft_bounce',
    hard_bounce: 'hard_bounce',
    blocked: 'blocked',
    invalid_email: 'invalid_email',
    spam: 'spam',
    complained: 'spam',
    error: 'error'
};

/** The Brevo event names this record accepts — `blocked`, `deferred` and `error` included. */
export const ACCEPTED_NOTICE_EVENTS: ReadonlySet<string> = new Set(
    Object.keys(EVENT_BY_BREVO_NAME)
);

/** `notification_log.recipient` is `varchar(255)`. */
const RECIPIENT_MAX_LENGTH = 255;
/** Upper bound for a Brevo `message-id`; real ones are well under 100 chars. */
const MESSAGE_ID_MAX_LENGTH = 512;

/** An address Brevo may prefix the reason with; its words never explain the bounce. */
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/**
 * Our code for a delivery reason. `unknown` is for text nothing in the list
 * explains; the caller stores `null` when Brevo sent no text at all (it does
 * not for `blocked` and `invalid_email`).
 *
 * The address is stripped before matching, so its words never decide, and the order
 * matters: a phrase that names the mailbox wins over the temporary and domain words,
 * and those win over the generic phrases, which servers also use for a missing domain
 * or a mailbox that is only busy.
 */
const REASON_PATTERNS: ReadonlyArray<readonly [pattern: RegExp, code: MailDeliveryReason]> = [
    [/quota|mailbox is full|storage|insufficient/, 'mailbox_full'],
    [
        /spam|junk|blacklist|black list|blocklist|block list|reputation|abuse|policy/,
        'rejected_as_spam'
    ],
    [
        /unknown user|user unknown|no such user|recipient not found|unknown recipient|no mailbox|invalid recipient|bad destination|unknown address/,
        'mailbox_not_found'
    ],
    [
        /temporar|greylist|graylist|try again|later|timed out|timeout|busy|deferred|\b4[2-5]\d\b/,
        'temporary'
    ],
    [/dns|\bmx\b|domain|no mail exchanger|relay|nxdomain/, 'domain_problem'],
    [/does not exist|not found|mailbox unavailable/, 'mailbox_not_found']
];

/**
 * Turns the provider's free text into one of our reason codes. The text itself
 * never leaves this function: what comes back is safe to store and to show.
 *
 * @param reason - The `reason` field of the notice, when Brevo sent one.
 * @returns A code, `unknown` for text nothing explains, `null` without text.
 */
export function classifyDeliveryReason(
    reason: string | undefined | null
): MailDeliveryReason | null {
    if (typeof reason !== 'string') return null;
    const text = reason.trim().toLowerCase().replace(EMAIL_IN_TEXT, ' ');
    if (!text.trim()) return null;
    for (const [pattern, code] of REASON_PATTERNS) {
        if (pattern.test(text)) return code;
    }
    return 'unknown';
}

/**
 * The time of a notice. Brevo sends `ts_event` or `ts` in unix seconds that
 * are always UTC, and `date` as the server's CET/CEST wall clock WITHOUT a
 * zone marker — a JS `Date` parses that with the machine's own offset, so the
 * seconds win and `date` is only the fallback of a payload without them
 * (HOS-3775 review round 2, I1). Without any of them, `null`: the notice's
 * time is part of what keeps a redelivery from becoming a second row, so no
 * time may be invented here.
 *
 * @param raw - The raw notice fields.
 * @returns The notice's time, or `null` when it carries none that parses.
 */
export function parseNoticeTime(raw: {
    readonly date?: string;
    readonly ts_event?: number;
    readonly ts?: number;
}): Date | null {
    const seconds = raw.ts_event ?? raw.ts;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
        return new Date(seconds * 1000);
    }
    if (typeof raw.date === 'string') {
        const parsed = new Date(raw.date);
        if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return null;
}

const noticeFieldsSchema = z.object({
    email: z.email().max(RECIPIENT_MAX_LENGTH),
    messageId: z.string().trim().min(1).max(MESSAGE_ID_MAX_LENGTH),
    at: z.date()
});

/** Outcome of {@link recordTransactionalDelivery}. */
export type TransactionalDeliveryOutcome = 'recorded' | 'ignored' | 'invalid' | 'write_failed';

/**
 * Records one Brevo delivery notice of a transactional or newsletter mail
 * (HOS-3775). Idempotent: a redelivery of the same notice is a no-op. Opens and
 * clicks are not recorded here.
 *
 * Once stored, now or by an earlier delivery, it is offered again to the direct
 * emails: the id of a group email may have been saved after the caller asked. This
 * must stay after the committed write. The group sender reads the stored notices
 * after it saves an id, so one of the two always finds the other.
 *
 * @param input.eventType - Brevo `event` field.
 * @param input.email - The address the notice is about.
 * @param input.messageId - Brevo `message-id` of the mail.
 * @param input.reason - The provider's free-text reason, when sent.
 * @param input.at - The notice's own time; `null` when it carries none.
 * @returns `recorded` when the notice is in the table (now or earlier);
 *   `ignored` for events that are not notices of a mail (opens, clicks);
 *   `invalid` when fields fail validation (the caller logs and skips it, never
 *   503, or Brevo would redeliver a poison event forever); `write_failed` when
 *   the write, or the one on the direct email, threw (the caller answers 503 so
 *   Brevo redelivers).
 */
export async function recordTransactionalDelivery(input: {
    readonly eventType: string;
    readonly email: string;
    readonly messageId: string | undefined;
    readonly reason: string | undefined;
    readonly at: Date | null;
}): Promise<TransactionalDeliveryOutcome> {
    const event = EVENT_BY_BREVO_NAME[input.eventType];
    if (!event) return 'ignored';
    const fields = noticeFieldsSchema.safeParse({
        email: input.email,
        messageId: input.messageId,
        at: input.at
    });
    if (!fields.success) {
        // The reason and the address stay out of the log: counts and paths only.
        apiLogger.warn(
            { issues: fields.error.issues.map((issue) => issue.path.join('.')), event },
            'Brevo webhook: invalid delivery notice, skipped'
        );
        return 'invalid';
    }
    try {
        const { inserted } = await mailDeliveryEventModel.record({
            provider: 'brevo',
            providerMessageId: fields.data.messageId,
            recipient: fields.data.email,
            event,
            reasonCode: event === 'delivered' ? null : classifyDeliveryReason(input.reason),
            occurredAt: fields.data.at
        });
        apiLogger.info(
            { inserted, event },
            'Brevo webhook: delivery notice recorded in mail_delivery_event'
        );
    } catch (err) {
        apiLogger.error(
            { error: err instanceof Error ? err.message : String(err), event },
            'Brevo webhook: failed to record the delivery notice, asking Brevo to redeliver'
        );
        return 'write_failed';
    }
    // Ignores by itself the kinds that do not move a direct email (`blocked`, `spam`, ...).
    const directOutcome = await recordDirectEmailEvent({
        eventType: input.eventType,
        messageId: fields.data.messageId,
        at: fields.data.at
    });
    return directOutcome === 'write_failed' ? 'write_failed' : 'recorded';
}
