import type {
    MailDeliveryEventKind,
    MailDeliveryReasonValue,
    OutgoingMail,
    OutgoingMailFilter,
    OutgoingMailSource,
    OutgoingMailStatus
} from '@repo/schemas';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    OUTBOX_LAST_ERROR_MARKERS,
    type OutboxLastErrorMarker
} from '../../schemas/email-outbox/email_outbox.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { escapeLikePattern } from '../../utils/drizzle-helpers.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/** Raw row of the list query, before the row shape is applied. */
interface OutgoingMailQueryRow {
    readonly id: string;
    readonly source: string;
    readonly template_id: string;
    readonly recipient: string;
    readonly recipient_user_id: string | null;
    readonly subject: string | null;
    /** The send row's own stored status (`email_outbox.status` / `notification_log.status`). */
    readonly send_status: string;
    /** The resolved status of the row, computed by `resolvedStatusExpression`. */
    readonly status: string;
    readonly attempts: number | null;
    readonly created_at: Date;
    readonly sent_at: Date | null;
    readonly provider_message_id: string | null;
    readonly last_error: string | null;
    readonly resent_from_id: string | null;
    readonly delivery_event: string | null;
    readonly delivery_at: Date | null;
    readonly delivery_reason: string | null;
    readonly total: string | number;
}

/** Result page of {@link OutgoingMailModel.list}. */
export interface OutgoingMailPage {
    readonly items: OutgoingMail[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
}

/**
 * The resolved status of a union row, mirroring `resolveOutgoingMailStatus`
 * (`@repo/schemas/entities/outgoingMail`, HOS-3771): the last notice by its own
 * instant wins; without one, the send status maps per origin — which collapses
 * to one map here, because the origin vocabularies never disagree. Exported so
 * `test/models/outgoing-mail-status-parity.test.ts` can compare this SQL rule
 * against the schema one (revision 1, M7).
 */
export function resolvedStatusExpression(): SQL {
    return sql`CASE
        WHEN d.delivery_event IS NOT NULL THEN CASE d.delivery_event
            WHEN 'delivered' THEN 'delivered'
            WHEN 'deferred' THEN 'delayed'
            WHEN 'soft_bounce' THEN 'bounced'
            WHEN 'hard_bounce' THEN 'bounced'
            WHEN 'invalid_email' THEN 'bounced'
            WHEN 'spam' THEN 'bounced'
            WHEN 'blocked' THEN 'blocked'
            WHEN 'error' THEN 'failed'
            ELSE 'failed'
        END
        WHEN m.send_status = 'failed' AND m.last_error LIKE 'suppressed:%' THEN 'suppressed'
        ELSE CASE m.send_status
            WHEN 'pending' THEN 'waiting'
            WHEN 'queued' THEN 'waiting'
            WHEN 'processing' THEN 'waiting'
            WHEN 'retry' THEN 'retrying'
            WHEN 'sent' THEN 'sent'
            WHEN 'bounced' THEN 'bounced'
            WHEN 'suppressed' THEN 'suppressed'
            WHEN 'skipped' THEN 'suppressed'
            WHEN 'failed' THEN 'failed'
            WHEN 'undeliverable' THEN 'failed'
            ELSE 'failed'
        END
    END`;
}

/** Matches unresolved failures against the same reference instant as Pendientes. */
function pendingOutboxCondition(now: Date): SQL {
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
    return sql`o.status = 'failed'
        AND o.created_at BETWEEN ${weekAgo} AND ${now}
        AND (o.last_error IS NULL OR o.last_error NOT LIKE 'suppressed:%')
        AND NOT EXISTS (SELECT 1 FROM email_outbox r WHERE r.resent_from_id = o.id)`;
}

/** The outer filters of the list, all on the union output. */
function filterConditions(filter: OutgoingMailFilter, id?: string): SQL[] {
    const conditions: SQL[] = [];
    if (id !== undefined) conditions.push(sql`m.id = ${id}`);
    if (filter.recipient !== undefined) {
        const term = filter.recipient.trim();
        if (term.includes('@')) {
            conditions.push(sql`lower(m.recipient) = lower(${term})`);
        } else {
            // A partial search without `@`: escape the LIKE wildcards and fold
            // accents on both sides, the same pair `safeIlike` applies.
            const pattern = `%${escapeLikePattern(term)}%`;
            conditions.push(sql`unaccent(m.recipient) ILIKE unaccent(${pattern})`);
        }
    }
    if (filter.recipientUserId !== undefined)
        conditions.push(sql`m.recipient_user_id = ${filter.recipientUserId}`);
    if (filter.templateId !== undefined) conditions.push(sql`m.template_id = ${filter.templateId}`);
    if (filter.status !== undefined)
        conditions.push(sql`${resolvedStatusExpression()} = ${filter.status}`);
    if (filter.source !== undefined) conditions.push(sql`m.source = ${filter.source}`);
    if (filter.fromDate !== undefined) conditions.push(sql`m.created_at >= ${filter.fromDate}`);
    if (filter.toDate !== undefined) conditions.push(sql`m.created_at <= ${filter.toDate}`);
    if (filter.pendingAsOf !== undefined) {
        conditions.push(sql`m.source = 'queue' AND m.id IN (
            SELECT 'outbox:' || o.id::text FROM email_outbox o
            WHERE ${pendingOutboxCondition(new Date(filter.pendingAsOf))}
        )`);
    }
    return conditions;
}

/** The shared union + filter CTEs of the list, parameterised by the outer filters. */
function mailWithFilters(filter: OutgoingMailFilter, id?: string, noticesThrough?: Date): SQL {
    const conditions = filterConditions(filter, id);
    const where = conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
    return sql`
        WITH mail AS (
            SELECT
                'outbox:' || o.id::text AS id,
                'queue'::text AS source,
                o.template AS template_id,
                o.recipient_email AS recipient,
                o.recipient_user_id AS recipient_user_id,
                NULL::text AS subject,
                o.status AS send_status,
                o.attempts::int AS attempts,
                o.created_at,
                NULL::timestamptz AS sent_at,
                o.provider_message_id AS provider_message_id,
                o.last_error,
                o.resent_from_id
            FROM email_outbox o
            UNION ALL
            SELECT
                'log:' || l.id::text,
                CASE WHEN l.metadata->>'source' = 'app_email' THEN 'app' ELSE 'notification' END,
                COALESCE(l.template_id, l.type),
                l.recipient,
                CASE
                    WHEN l.metadata->>'userId' ~*
                        '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                    THEN (l.metadata->>'userId')::uuid
                    ELSE NULL
                END,
                l.subject,
                l.status,
                NULL::int,
                l.created_at,
                l.sent_at,
                l.metadata->>'messageId',
                NULL::text,
                NULL::uuid
            FROM notification_log l
            WHERE l.channel = 'email'
                AND l.metadata->>'source' IS DISTINCT FROM 'email_outbox'
                AND l.metadata->>'kind' IS DISTINCT FROM 'provider_bounce'
        ),
        filtered AS (
            SELECT
                m.*,
                ${resolvedStatusExpression()} AS status,
                d.delivery_event,
                d.delivery_at,
                d.delivery_reason
            FROM mail m
            LEFT JOIN LATERAL (
                SELECT d2.event AS delivery_event, d2.occurred_at AS delivery_at,
                    d2.reason_code AS delivery_reason
                FROM mail_delivery_event d2
                WHERE d2.provider_message_id = m.provider_message_id
                    AND d2.recipient = lower(m.recipient)
                    ${noticesThrough ? sql`AND d2.received_at <= ${noticesThrough}` : sql``}
                ORDER BY d2.occurred_at DESC, d2.received_at DESC
                LIMIT 1
            ) d ON true
            ${where}
        )
    `;
}

/** The count of the filtered population; computed in the base, never from the rows. */
function countQuery(filter: OutgoingMailFilter): SQL {
    return sql`${mailWithFilters(filter)} SELECT count(*) AS total FROM filtered`;
}

/** The page rows of the filtered population, newest first. */
function pageQuery(filter: OutgoingMailFilter, offset: number): SQL {
    return sql`
        ${mailWithFilters(filter)}
        SELECT * FROM filtered
        ORDER BY created_at DESC, id DESC
        LIMIT ${filter.pageSize} OFFSET ${offset}
    `;
}

/** The known `last_error` marker of a queue row; the provider text stays behind. */
function extractErrorMarker(lastError: string | null): OutboxLastErrorMarker | 'unknown' | null {
    if (!lastError) return null;
    for (const marker of Object.values(OUTBOX_LAST_ERROR_MARKERS)) {
        if (lastError.startsWith(marker)) return marker;
    }
    return 'unknown';
}

/** Applies the row shape, including the resendability of the sheet's rule. */
function toOutgoingMail(row: OutgoingMailQueryRow): OutgoingMail {
    const source = row.source as OutgoingMailSource;
    // Resendability reads the send row's own status, never the one the last notice
    // resolved: F7.48 allows resending a `sent` mail, and the mail that bounced is
    // no longer in the queue, so a resolved `bounced` must not hide the button.
    const resendable =
        source === 'queue' && (row.send_status === 'failed' || row.send_status === 'sent');
    // The marker is the queue's current state, not history: a resent mail keeps
    // its old `last_error` (markSent does not clean it), so the marker only
    // leaves the row while the send is still failing or retrying (revision 1, M2).
    const errorMarker =
        row.send_status === 'failed' || row.send_status === 'retry'
            ? extractErrorMarker(row.last_error)
            : null;
    return {
        id: row.id,
        source,
        templateId: row.template_id,
        recipient: row.recipient,
        recipientUserId: row.recipient_user_id,
        subject: row.subject,
        status: row.status as OutgoingMailStatus,
        attempts: row.attempts,
        createdAt: new Date(row.created_at),
        sentAt: row.sent_at ? new Date(row.sent_at) : null,
        providerMessageId: row.provider_message_id,
        deliveryEvent: (row.delivery_event as MailDeliveryEventKind | null) ?? null,
        deliveryAt: row.delivery_at ? new Date(row.delivery_at) : null,
        deliveryReason: (row.delivery_reason as MailDeliveryReasonValue | null) ?? null,
        errorMarker,
        resendable,
        resendBlockedReason: resendable
            ? null
            : source === 'queue'
              ? 'still_queued'
              : 'not_in_queue',
        resentFromId: row.resent_from_id
    };
}

/**
 * Reads the outgoing-mail list (HOS-3771): one row per mail sent by the queue
 * or by a direct app send — the queue's per-attempt log rows and the provider's
 * address bounces are facts about an attempt or an address, not a mail — joined
 * to the last delivery notice by provider message id and recipient, so one
 * message id with two recipients never crosses notices. Total computed in the
 * base. The queue rows never expose their `payload` and the notice never
 * exposes the provider's text: the reason comes back as our own code.
 *
 * Log context carries switches and counts only, never the searched address.
 */
export class OutgoingMailModel {
    public entityName = 'outgoing_mail';

    /** Counts resolved mail statuses and provider evidence as of the supplied clock. */
    async summarize(
        {
            now,
            dayAgo,
            weekAgo
        }: { readonly now: Date; readonly dayAgo: Date; readonly weekAgo: Date },
        tx?: DrizzleClient
    ) {
        const { rows } = await (tx ?? getDb()).execute<{
            period: '24h' | '7d';
            sent: number;
            delivered: number;
            bounced: number;
            blocked: number;
            failed: number;
            suppressed: number;
            withoutNotice: number;
            lastNoticeAt: Date | string | null;
        }>(sql`
            ${mailWithFilters({ page: 1, pageSize: 1, fromDate: weekAgo, toDate: now }, undefined, now)},
            periods(period, starts_at) AS (VALUES ('24h', ${dayAgo}::timestamptz), ('7d', ${weekAgo}::timestamptz)),
            notice AS (SELECT max(received_at) AS last_at FROM mail_delivery_event WHERE received_at <= ${now})
            SELECT p.period, count(*) FILTER (WHERE f.status = 'sent')::int AS sent,
                count(*) FILTER (WHERE f.status = 'delivered')::int AS delivered,
                count(*) FILTER (WHERE f.status = 'bounced')::int AS bounced,
                count(*) FILTER (WHERE f.status = 'blocked')::int AS blocked,
                count(*) FILTER (WHERE f.status = 'failed')::int AS failed,
                count(*) FILTER (WHERE f.status = 'suppressed')::int AS suppressed,
                count(*) FILTER (WHERE f.status = 'sent' AND f.delivery_event IS NULL)::int AS "withoutNotice",
                n.last_at AS "lastNoticeAt"
            FROM periods p CROSS JOIN notice n
            LEFT JOIN filtered f ON f.created_at >= p.starts_at
            GROUP BY p.period, n.last_at ORDER BY p.period
        `);
        const lastNoticeAt = rows[0]?.lastNoticeAt;
        return {
            windows: rows.map(({ lastNoticeAt: _, ...window }) => window),
            lastNoticeAt: lastNoticeAt ? new Date(lastNoticeAt) : null
        };
    }

    /** Reads the unresolved queue size and oldest creation time in one query. */
    async countPendingFailures(now: Date) {
        const { rows } = await getDb().execute<{
            count: number;
            oldest_at: Date | string | null;
        }>(sql`
            SELECT count(*)::int AS count, min(o.created_at) AS oldest_at
            FROM email_outbox o WHERE ${pendingOutboxCondition(now)}
        `);
        const [row] = rows;
        if (!row) throw new Error('Outgoing mail aggregate returned no row');
        return { count: row.count, oldestAt: row.oldest_at ? new Date(row.oldest_at) : null };
    }

    /** Finds one mail by its public ID using the same safe projection as the list. */
    async findById(id: string, tx?: DrizzleClient): Promise<OutgoingMail | null> {
        try {
            const { rows } = await (tx ?? getDb()).execute<Record<string, unknown>>(
                sql`${mailWithFilters({ page: 1, pageSize: 1 }, id)} SELECT * FROM filtered LIMIT 1`
            );
            // DRIZZLE-LIMITATION: execute() cannot infer the row shape of a raw query.
            return rows[0] ? toOutgoingMail(rows[0] as unknown as OutgoingMailQueryRow) : null;
        } catch (error) {
            const safe = toSafeDbError(error);
            throw new DbError(this.entityName, 'findById', {}, safe.message, safe);
        }
    }

    /**
     * @param filter - The filters and page.
     * @param tx - Optional transaction client.
     * @returns One page of mails, newest first, with the base-side total.
     * @throws DbError if the query fails.
     */
    async list(filter: OutgoingMailFilter, tx?: DrizzleClient): Promise<OutgoingMailPage> {
        const db = tx ?? getDb();
        const offset = (filter.page - 1) * filter.pageSize;
        const logContext = {
            page: filter.page,
            pageSize: filter.pageSize,
            hasRecipient: filter.recipient !== undefined,
            hasUser: filter.recipientUserId !== undefined,
            hasTemplate: filter.templateId !== undefined,
            status: filter.status ?? null,
            source: filter.source ?? null
        };
        try {
            // Two reads over the same CTEs: the total must survive an empty page,
            // so it is its own query and never a column of the page rows.
            const [counted, paged] = await Promise.all([
                db.execute<{ total: string | number }>(countQuery(filter)),
                db.execute<Record<string, unknown>>(pageQuery(filter, offset))
            ]);
            // DRIZZLE-LIMITATION: db.execute() types rows as the caller's generic; the union raw rows only exist as this local interface.
            const rows = paged.rows as unknown as OutgoingMailQueryRow[];
            const total = Number(counted.rows[0]?.total ?? 0);
            try {
                logQuery(this.entityName, 'list', logContext, { rowCount: rows.length, total });
            } catch {}
            return {
                items: rows.map(toOutgoingMail),
                total,
                page: filter.page,
                pageSize: filter.pageSize
            };
        } catch (error) {
            const safe = toSafeDbError(error);
            try {
                logError(this.entityName, 'list', logContext, safe);
            } catch {}
            throw new DbError(this.entityName, 'list', logContext, safe.message, safe);
        }
    }
}

/** Singleton instance of {@link OutgoingMailModel}. */
export const outgoingMailModel = new OutgoingMailModel();
