import type { OutgoingMailSource, OutgoingMailTimelineItem } from '@repo/schemas';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { OUTBOX_LAST_ERROR_MARKERS } from '../../schemas/email-outbox/email_outbox.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';

const MAX_STEPS = 100;
const MAIL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function selectMail(source: OutgoingMailSource, id: string): SQL {
    if (source === 'queue')
        return sql`
        SELECT id, recipient_email AS recipient, created_at, status,
               CASE WHEN status = 'sent' THEN updated_at END AS sent_at,
               provider_message_id AS message_id
        FROM email_outbox WHERE id = ${id}::uuid
    `;
    return sql`
        SELECT id, recipient, created_at, status, sent_at, metadata->>'messageId' AS message_id
        FROM notification_log
        WHERE id = ${id}::uuid AND channel = 'email'
            AND metadata->>'source' IS DISTINCT FROM 'email_outbox'
            AND metadata->>'kind' IS DISTINCT FROM 'provider_bounce'
            AND (CASE WHEN metadata->>'source' = 'app_email' THEN 'app' ELSE 'notification' END) = ${source}
    `;
}

function timelineQuery(source: OutgoingMailSource, id: string): SQL {
    const markerCases = sql.join(
        Object.values(OUTBOX_LAST_ERROR_MARKERS).map(
            (marker) => sql`WHEN starts_with(l.error_message, ${marker}) THEN ${marker}::text`
        ),
        sql` `
    );
    return sql`
        WITH mail AS (${selectMail(source, id)}),
        attempt_log AS (
            SELECT l.id, l.created_at, l.sent_at, l.status, l.metadata->>'kind' AS kind,
                CASE WHEN l.metadata->>'kind' = 'attempt' THEN l.metadata->>'messageId' END AS message_id,
                CASE ${markerCases}
                    WHEN l.status = 'bounced' THEN ${OUTBOX_LAST_ERROR_MARKERS.HARD_BOUNCE}
                    WHEN l.error_message IS NOT NULL THEN 'unknown'
                END AS detail
            FROM mail m JOIN notification_log l ON l.metadata->>'outboxId' = m.id::text
            WHERE ${source === 'queue'} AND l.channel = 'email'
              AND l.metadata->>'kind' IN ('attempt', 'suppression', 'escalation')
        ), message_ids AS (
            SELECT message_id FROM mail WHERE message_id IS NOT NULL
            UNION
            SELECT message_id FROM attempt_log WHERE message_id IS NOT NULL
        ), steps AS (
            SELECT created_at AS at, 'created' AS kind, NULL::text AS detail, 0 AS rank, id FROM mail
            UNION ALL
            SELECT created_at, CASE kind WHEN 'suppression' THEN 'suppressed'
                WHEN 'escalation' THEN 'escalated' ELSE 'attempt' END,
                detail, 1, id FROM attempt_log
            UNION ALL
            SELECT COALESCE(sent_at, created_at), 'sent', NULL, 2, id
                FROM attempt_log WHERE kind = 'attempt' AND status = 'sent'
            UNION ALL
            SELECT COALESCE(sent_at, created_at), 'sent', NULL, 2, id FROM mail
                WHERE status = 'sent' AND NOT EXISTS (
                    SELECT 1 FROM attempt_log WHERE kind = 'attempt' AND status = 'sent'
                )
            UNION ALL
            SELECT created_at, 'suppressed', NULL, 1, id FROM mail
                WHERE status IN ('suppressed', 'skipped')
            UNION ALL
            SELECT created_at, 'attempt', 'unknown', 1, id FROM mail
                WHERE ${source !== 'queue'} AND status IN ('failed', 'bounced', 'undeliverable')
            UNION ALL
            SELECT d.occurred_at, 'notice', CASE WHEN d.event <> 'delivered' THEN d.reason_code END, 3, d.id
            FROM mail m CROSS JOIN message_ids ids
            JOIN mail_delivery_event d ON d.provider = 'brevo'
                AND d.provider_message_id = ids.message_id AND d.recipient = lower(m.recipient)
        )
        SELECT at, kind, detail FROM steps ORDER BY at, rank, id LIMIT ${MAX_STEPS}
    `;
}

/** Reads mail history without exposing recipients, subjects, payloads or provider error text. */
export class OutgoingMailTimelineModel {
    /** Returns at most 100 chronological steps for a raw UUID or the public list ID. */
    async findTimeline(
        input: { readonly source: OutgoingMailSource; readonly id: string },
        tx?: DrizzleClient
    ): Promise<OutgoingMailTimelineItem[]> {
        const { source } = input;
        const prefix = source === 'queue' ? 'outbox:' : 'log:';
        const id = input.id.startsWith(prefix) ? input.id.slice(prefix.length) : input.id;
        if (!MAIL_UUID.test(id)) return [];
        try {
            const result = await (tx ?? getDb()).execute<OutgoingMailTimelineItem>(
                timelineQuery(source, id)
            );
            return result.rows.map(({ at, kind, detail }) => ({ at: new Date(at), kind, detail }));
        } catch (error) {
            const safe = toSafeDbError(error);
            throw new DbError('outgoing_mail', 'findTimeline', { source }, safe.message, safe);
        }
    }
}

/** Singleton read model for mail histories. */
export const outgoingMailTimelineModel = new OutgoingMailTimelineModel();
