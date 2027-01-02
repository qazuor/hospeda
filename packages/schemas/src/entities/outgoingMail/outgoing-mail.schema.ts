import { z } from 'zod';

/** Idempotency key scoped to a single original outgoing message. */
export const OutgoingMailResendInputSchema = z.strictObject({ requestId: z.uuid() });

/**
 * Closed vocabularies `@repo/db` owns (`mail_delivery_event.dbschema.ts`); these
 * copies are kept aligned by `packages/db/test/mail-delivery-vocabulary-parity.test.ts`.
 */
export const MAIL_DELIVERY_EVENT_VALUES = [
    'delivered',
    'deferred',
    'soft_bounce',
    'hard_bounce',
    'blocked',
    'invalid_email',
    'spam',
    'error'
] as const;

/** One kind of delivery notice (copy of `MAIL_DELIVERY_EVENTS`). */
export type MailDeliveryEventKind = (typeof MAIL_DELIVERY_EVENT_VALUES)[number];

export const MAIL_DELIVERY_REASON_VALUES = [
    'mailbox_full',
    'mailbox_not_found',
    'rejected_as_spam',
    'domain_problem',
    'temporary',
    'unknown'
] as const;

/** One delivery-failure reason code (copy of `MAIL_DELIVERY_REASONS`). */
export type MailDeliveryReasonValue = (typeof MAIL_DELIVERY_REASON_VALUES)[number];

/** The one status the outgoing-mail list shows, resolved by {@link resolveOutgoingMailStatus}. */
export const OUTGOING_MAIL_STATUSES = [
    'waiting',
    'retrying',
    'sent',
    'delivered',
    'delayed',
    'bounced',
    'blocked',
    'failed',
    'suppressed'
] as const;

/** One outgoing-mail status. */
export type OutgoingMailStatus = (typeof OUTGOING_MAIL_STATUSES)[number];

export const OutgoingMailStatusSchema = z.enum(OUTGOING_MAIL_STATUSES);

/** Where a mail was sent from. */
export const OUTGOING_MAIL_SOURCES = ['queue', 'notification', 'app'] as const;

/** One outgoing-mail origin. */
export type OutgoingMailSource = (typeof OUTGOING_MAIL_SOURCES)[number];

export const OutgoingMailSourceSchema = z.enum(OUTGOING_MAIL_SOURCES);

/**
 * The status a notice names, whatever the send row said. The last notice by its
 * own instant wins; `complained` was stored as `spam`. Exported for the parity
 * test that keeps the SQL copy in `@repo/db` honest (HOS-3771).
 */
export const OUTGOING_MAIL_DELIVERY_EVENT_STATUS: Readonly<
    Record<MailDeliveryEventKind, OutgoingMailStatus>
> = {
    delivered: 'delivered',
    deferred: 'delayed',
    soft_bounce: 'bounced',
    hard_bounce: 'bounced',
    invalid_email: 'bounced',
    spam: 'bounced',
    blocked: 'blocked',
    error: 'failed'
};

/**
 * The status of a send without notices, per origin. `queue` reads the outbox's
 * lifecycle; `notification` and `app` read the log's. The vocabularies are
 * closed by CHECK constraints, so the fallback is unreachable from the base.
 * Exported for the parity test that keeps the SQL copy in `@repo/db` honest.
 */
export const OUTGOING_MAIL_SEND_STATUS_BY_SOURCE: Readonly<
    Record<OutgoingMailSource, Readonly<Record<string, OutgoingMailStatus>>>
> = {
    queue: {
        pending: 'waiting',
        processing: 'waiting',
        retry: 'retrying',
        sent: 'sent',
        failed: 'failed'
    },
    notification: {
        queued: 'waiting',
        pending: 'waiting',
        sent: 'sent',
        failed: 'failed',
        bounced: 'bounced',
        suppressed: 'suppressed',
        undeliverable: 'failed',
        skipped: 'suppressed'
    },
    app: {
        sent: 'sent',
        failed: 'failed',
        skipped: 'suppressed'
    }
};

/**
 * The status the list shows for one mail (HOS-3771, AC-F7b-1.3/1.4): the last
 * delivery notice by `occurred_at` wins over the send row; without notices the
 * send's own status, mapped per origin. The queue stores a suppressed mail as
 * `failed` with a `suppressed:<cause>` marker, and it reads as `suppressed`.
 *
 * @param input - Origin, the send row's stored status and marker, and the last notice.
 * @returns One of the closed status set.
 */
export function resolveOutgoingMailStatus(input: {
    readonly source: OutgoingMailSource;
    readonly sendStatus: string;
    readonly deliveryEvent: MailDeliveryEventKind | null;
    readonly lastError?: string | null;
}): OutgoingMailStatus {
    if (input.deliveryEvent) return OUTGOING_MAIL_DELIVERY_EVENT_STATUS[input.deliveryEvent];
    if (input.sendStatus === 'failed' && input.lastError?.startsWith('suppressed:')) {
        return 'suppressed';
    }
    return OUTGOING_MAIL_SEND_STATUS_BY_SOURCE[input.source][input.sendStatus] ?? 'failed';
}

/** One row of the outgoing-mail list (HOS-3771). Amounts of the mail body never appear. */
export const OutgoingMailSchema = z.object({
    /** `outbox:<uuid>` or `log:<uuid>`, so one id names one row of one place. */
    id: z
        .string()
        .regex(/^(outbox|log):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    source: OutgoingMailSourceSchema,
    templateId: z.string(),
    recipient: z.string(),
    recipientUserId: z.uuid().nullable(),
    subject: z.string().nullable(),
    status: OutgoingMailStatusSchema,
    attempts: z.number().int().nonnegative().nullable(),
    createdAt: z.date(),
    sentAt: z.date().nullable(),
    providerMessageId: z.string().nullable(),
    /** The last notice's kind, when one was received. */
    deliveryEvent: z.enum(MAIL_DELIVERY_EVENT_VALUES).nullable(),
    /** The last notice's own time. */
    deliveryAt: z.date().nullable(),
    /** Our code for the notice's reason, never the provider's text. */
    deliveryReason: z.enum(MAIL_DELIVERY_REASON_VALUES).nullable(),
    /** A known `last_error` marker of the queue, or `unknown`; never the provider text. */
    errorMarker: z.string().nullable(),
    resendable: z.boolean(),
    resendBlockedReason: z.string().nullable(),
    /** The row this one resends, for a resend still waiting in the queue. */
    resentFromId: z.uuid().nullable()
});

/** Identity of the newly queued message, or the existing row on retry, as the list names it. */
export const OutgoingMailResendResultSchema = z.object({
    id: OutgoingMailSchema.shape.id,
    alreadyQueued: z.boolean()
});

/** One outgoing-mail row. */
export type OutgoingMail = z.infer<typeof OutgoingMailSchema>;

/** Filters and page of the outgoing-mail list. */
export const OutgoingMailFilterSchema = z.object({
    recipient: z.string().max(255).optional(),
    recipientUserId: z.uuid().optional(),
    templateId: z.string().max(100).optional(),
    status: OutgoingMailStatusSchema.optional(),
    source: OutgoingMailSourceSchema.optional(),
    fromDate: z.coerce.date().optional(),
    toDate: z.coerce.date().optional(),
    pendingAsOf: z.iso.datetime().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
});

/** Filters and page of the outgoing-mail list. */
export type OutgoingMailFilter = z.infer<typeof OutgoingMailFilterSchema>;

/** A chronological mail event with a safe detail code, never provider text. */
export const OutgoingMailTimelineItemSchema = z.object({
    at: z.date(),
    kind: z.enum(['created', 'attempt', 'sent', 'suppressed', 'escalated', 'notice']),
    detail: z.string().nullable()
});

/** One event in the outgoing mail timeline. */
export type OutgoingMailTimelineItem = z.infer<typeof OutgoingMailTimelineItemSchema>;
const summaryCount = z.number().int().nonnegative();

/** Outgoing mail counts and availability of delivery notices. */
export const OutgoingMailSummarySchema = z.object({
    asOf: z.iso.datetime().optional(),
    windows: z.array(
        z.object({
            period: z.enum(['24h', '7d']),
            sent: summaryCount,
            delivered: summaryCount.nullable(),
            bounced: summaryCount,
            blocked: summaryCount,
            failed: summaryCount,
            suppressed: summaryCount,
            withoutNotice: summaryCount
        })
    ),
    provider: z.object({
        lastNoticeAt: z.iso.datetime().nullable(),
        state: z.enum(['ok', 'no_notices', 'unknown'])
    })
});
