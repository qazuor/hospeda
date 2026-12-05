import { and, asc, type DrizzleClient, domainEvent, eq } from '@repo/db';

/** A subscription's plan version and billing option pair. */
export interface SubscriptionAnchor {
    readonly planVersionId: string;
    readonly billingOptionId: string;
}

/** Field the S38 event uses to record the instant the applied change took effect (HOS-2345). */
export const SCHEDULED_CHANGE_EFFECTIVE_AT_FIELD = 'effective_at';

/**
 * Field the S38 event uses to record the `plan_migration_subscription` that queued the
 * applied change, or null for a subscriber-requested change (HOS-2780 D-15). Events
 * written before it lack the field: they read as null.
 */
export const SCHEDULED_CHANGE_PLAN_MIGRATION_FIELD = 'plan_migration_subscription_id';

/** One applied S38 change, as {@link readAppliedChange} reads it from its event. */
export interface AppliedScheduledChange {
    /** The instant the new pair governs charges from (see `boundaryOf`). */
    readonly effectiveAt: Date;
    /** The plan migration participant that queued it; null for a subscriber's change. */
    readonly planMigrationSubscriptionId: string | null;
}

interface EventChange {
    readonly field: string;
    readonly old?: unknown;
    readonly new?: unknown;
}

function stringChange(
    changes: readonly EventChange[],
    field: string,
    side: 'old' | 'new'
): string | null {
    const value = changes.find((change) => change.field === field)?.[side];
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The instant from which an applied change's new anchor governs charges: the queued
 * `effective_at` the event records, or, for events written before HOS-2345, the
 * instant S38 applied it.
 */
function boundaryOf(event: {
    readonly occurredAt: Date;
    readonly changes: readonly EventChange[];
}): Date {
    const recorded = stringChange(event.changes, SCHEDULED_CHANGE_EFFECTIVE_AT_FIELD, 'new');
    const parsed = recorded ? new Date(recorded) : null;
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed : event.occurredAt;
}

/**
 * HOS-2345: resolves the anchor that governed a charge made at `at`, from the
 * `subscription.scheduled_change_applied` (S38) events. S38 is the only writer that
 * moves a live subscription's anchor to a different price, and it deletes its queue
 * row, so the events are the only record of the previous anchor.
 *
 * Returns the `old` pair of the first applied change whose boundary falls after `at`,
 * or `null` when no applied change happened after `at` (the current anchor governs).
 */
export async function readAnchorInForceAt(input: {
    readonly subscriptionId: string;
    readonly at: Date;
    readonly executor: DrizzleClient;
}): Promise<SubscriptionAnchor | null> {
    const events = await input.executor
        .select({ occurredAt: domainEvent.occurredAt, changes: domainEvent.changes })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.entityType, 'subscription'),
                eq(domainEvent.entityId, input.subscriptionId),
                eq(domainEvent.eventType, 'subscription.scheduled_change_applied')
            )
        )
        .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
    const next = events.find((event) => boundaryOf(event).getTime() > input.at.getTime());
    if (!next) return null;
    const planVersionId = stringChange(next.changes, 'plan_version_id', 'old');
    const billingOptionId = stringChange(next.changes, 'billing_option_id', 'old');
    return planVersionId && billingOptionId ? { planVersionId, billingOptionId } : null;
}

/**
 * HOS-2780 (`subscription.plan_changed` from S38): the latest applied change that moved
 * the subscription onto `planVersionId` / `billingOptionId`, read from the same
 * `subscription.scheduled_change_applied` events as {@link readAnchorInForceAt}.
 *
 * - `effectiveAt`: the queued `effective_at` the event records, or the instant S38
 *   applied it for events written before HOS-2345.
 * - `planMigrationSubscriptionId`: the plan migration participant the event records
 *   (D-15), null for a subscriber's change and for events written before D-15.
 *
 * @param input.subscriptionId - The subscription S38 changed
 * @param input.planVersionId - The pair's new plan version
 * @param input.billingOptionId - The pair's new billing option
 * @param input.executor - The caller's transaction
 * @returns The applied change, or `null` when no applied change has that new pair
 */
export async function readAppliedChange(input: {
    readonly subscriptionId: string;
    readonly planVersionId: string;
    readonly billingOptionId: string;
    readonly executor: DrizzleClient;
}): Promise<AppliedScheduledChange | null> {
    const events = await input.executor
        .select({ occurredAt: domainEvent.occurredAt, changes: domainEvent.changes })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.entityType, 'subscription'),
                eq(domainEvent.entityId, input.subscriptionId),
                eq(domainEvent.eventType, 'subscription.scheduled_change_applied')
            )
        )
        .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
    const matching = events.filter(
        (event) =>
            stringChange(event.changes, 'plan_version_id', 'new') === input.planVersionId &&
            stringChange(event.changes, 'billing_option_id', 'new') === input.billingOptionId
    );
    const latest = matching.at(-1);
    if (!latest) return null;
    return {
        effectiveAt: boundaryOf(latest),
        planMigrationSubscriptionId: stringChange(
            latest.changes,
            SCHEDULED_CHANGE_PLAN_MIGRATION_FIELD,
            'new'
        )
    };
}
