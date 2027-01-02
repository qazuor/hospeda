import { type SQL, sql } from 'drizzle-orm';

/**
 * Whether the last archive of a listing came from a status that lets it return on its own: it was
 * published, or hidden by billing. One archived from a draft never does. The SQL counterpart of
 * `isRestorableArchiveOrigin` (`@repo/verticals`).
 *
 * @param input.entityType - The vertical of the listing
 * @param input.entityId - SQL expression of the listing id, as text
 */
export function hasRestorableArchiveOrigin({
    entityType,
    entityId
}: {
    readonly entityType: string;
    readonly entityId: SQL;
}): SQL {
    return sql`EXISTS (
        SELECT 1 FROM (
            SELECT (change->>'old') AS origin
            FROM domain_event AS e
            CROSS JOIN LATERAL jsonb_array_elements(e.changes) AS changes(change)
            WHERE e.entity_type = ${entityType} AND e.entity_id = ${entityId}
              AND e.event_type = 'listing.status_changed'
              AND change->>'field' = 'publicationStatus'
              AND change->>'new' = 'ARCHIVED'
            ORDER BY e.occurred_at DESC, e.seq DESC LIMIT 1
        ) latest WHERE origin IN ('PUBLISHED', 'UNPUBLISHED_BY_BILLING')
    )`;
}
