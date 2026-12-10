import { type SQL, sql } from 'drizzle-orm';

/** Correlated eligibility predicate for a subscriber aliased as `ns`. */
export function buildSoftCapCondition({
    windowDays,
    excludeScheduleId,
    deliveredReferenceAt,
    pendingLookbackHours
}: {
    readonly windowDays?: number;
    readonly excludeScheduleId?: string;
    readonly deliveredReferenceAt?: Date;
    readonly pendingLookbackHours: number;
}): SQL {
    if (windowDays === undefined) return sql`TRUE`;
    const scheduleJoin = excludeScheduleId
        ? sql`JOIN newsletter_campaigns c ON c.id = d.campaign_id`
        : sql``;
    const scheduleCondition = excludeScheduleId
        ? sql`AND c.schedule_id IS DISTINCT FROM ${excludeScheduleId}::uuid`
        : sql``;
    // Catch-up editions use their slot for delivered history; reservations use dispatch time.
    const deliveredClock = deliveredReferenceAt
        ? sql`${deliveredReferenceAt.toISOString()}::timestamptz`
        : sql`statement_timestamp()`;
    return sql`NOT EXISTS (
        SELECT 1 FROM newsletter_campaign_deliveries d
        ${scheduleJoin}
        WHERE d.subscriber_id = ns.id
          AND (d.delivered_at >= ${deliveredClock} - (${windowDays} || ' days')::interval
             OR (d.status = 'pending' AND d.created_at >= statement_timestamp() - (${pendingLookbackHours} || ' hours')::interval))
          ${scheduleCondition}
    )`;
}
