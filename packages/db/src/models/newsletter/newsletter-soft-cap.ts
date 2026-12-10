import { type SQL, sql } from 'drizzle-orm';

/**
 * Correlated eligibility predicate for a subscriber aliased as `ns`.
 * Counts recent deliveries and pending reservations only for campaigns that
 * respect the cap. Manual bypasses and template versions with `ignore` are exempt.
 */
export function buildSoftCapCondition({
    weeklyCap,
    deliveredReferenceAt,
    pendingLookbackHours
}: {
    readonly weeklyCap?: number;
    readonly deliveredReferenceAt?: Date;
    readonly pendingLookbackHours: number;
}): SQL {
    if (weeklyCap === undefined) return sql`TRUE`;
    // Reservations retain the engine's 24-hour lifetime, regardless of the preview slot.
    const deliveredClock = deliveredReferenceAt
        ? sql`${deliveredReferenceAt.toISOString()}::timestamptz`
        : sql`statement_timestamp()`;
    return sql`(
        SELECT count(*) FROM newsletter_campaign_deliveries d
        JOIN newsletter_campaigns c ON c.id = d.campaign_id
        LEFT JOIN newsletter_schedule_runs r ON r.id = c.run_id AND r.schedule_id = c.schedule_id
        LEFT JOIN newsletter_schedule_versions v ON v.id = r.version_id AND v.schedule_id = r.schedule_id
        WHERE d.subscriber_id = ns.id
          AND NOT c.soft_cap_ignored
          AND v.soft_cap_policy IS DISTINCT FROM 'ignore'
          AND (d.delivered_at BETWEEN ${deliveredClock} - interval '168 hours' AND ${deliveredClock}
             OR (d.status = 'pending' AND d.created_at >= statement_timestamp() - (${pendingLookbackHours} || ' hours')::interval))
    ) < ${weeklyCap}`;
}
