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

/**
 * Field the S38 event uses to record the transaction that applied the change, as
 * `pg_current_xact_id()::text` read in that same transaction (HOS-2780 D-16). It equals
 * the `txid` the capture trigger stores on the `integration_fact` of the subscription
 * UPDATE, savepoints included (`pg_current_xact_id()` is the top-level transaction id,
 * unlike a row's `xmin`). Events written before it lack the field.
 */
export const SCHEDULED_CHANGE_TXID_FIELD = 'txid';

/** One applied S38 change, as {@link readAppliedChange} reads it from its event. */
export interface AppliedScheduledChange {
    /** The instant the new pair governs charges from (see `boundaryOf`). */
    readonly effectiveAt: Date;
    /** The plan migration participant that queued it; null for a subscriber's change. */
    readonly planMigrationSubscriptionId: string | null;
}

/** One entry of a domain event's `changes`. */
export interface EventChange {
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
 * The instant an applied S38 change took effect, exactly as {@link readAppliedChange}
 * reports it (`boundaryOf`). The HOS-2780 backfill dates its chunk windows with it: the
 * `subscription.plan_changed` an S38 event yields occurs at this instant, not at the
 * event's `occurred_at`.
 *
 * @param event - The S38 event's `occurredAt` and `changes`.
 * @returns The recorded `effective_at`, or `occurredAt` when none (or none valid) is recorded.
 */
export function appliedChangeEffectiveAt(event: {
    readonly occurredAt: Date;
    readonly changes: readonly EventChange[];
}): Date {
    return boundaryOf(event);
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

/** One `subscription.scheduled_change_applied` event, as {@link selectAppliedChange} reads it. */
export interface AppliedChangeEvent {
    readonly occurredAt: Date;
    readonly changes: readonly EventChange[];
}

/**
 * The outcome of looking up the applied change behind one subscription fact:
 * - `FOUND`: exactly one event explains the fact;
 * - `NONE`: no S38 event explains it (an anchor move with no S38 event, such as the
 *   seed's `reanchorSubscriptionsToVersion`);
 * - `AMBIGUOUS`: several events could explain it and nothing tells them apart. The
 *   caller must refuse the fact, never pick one.
 */
export type AppliedChangeSelection =
    | { readonly outcome: 'FOUND'; readonly change: AppliedScheduledChange }
    | { readonly outcome: 'NONE' }
    | { readonly outcome: 'AMBIGUOUS'; readonly candidates: number };

function appliedChangeOf(event: AppliedChangeEvent): AppliedScheduledChange {
    return {
        effectiveAt: boundaryOf(event),
        planMigrationSubscriptionId: stringChange(
            event.changes,
            SCHEDULED_CHANGE_PLAN_MIGRATION_FIELD,
            'new'
        )
    };
}

function exactlyOne(events: readonly AppliedChangeEvent[]): AppliedChangeSelection {
    const [only] = events;
    if (!only) return { outcome: 'NONE' };
    if (events.length > 1) return { outcome: 'AMBIGUOUS', candidates: events.length };
    return { outcome: 'FOUND', change: appliedChangeOf(only) };
}

/**
 * HOS-2780 D-16: picks, among a subscription's S38 events, the one that applied the
 * change a subscription fact captured. Pure: {@link readAppliedChange} feeds it.
 *
 * Only events whose `new` pair is `planVersionId` / `billingOptionId` are candidates.
 * Among them:
 * 1. the events whose recorded `txid` equals `factTxid` (the fact and the event were
 *    written by the same transaction): exactly one → it; several → `AMBIGUOUS`;
 * 2. none → the events with NO recorded `txid` (written before D-16): exactly one →
 *    it; several → `AMBIGUOUS` (a row that went A→B, B→A, A→B before D-16 has two
 *    A→B events and nothing says which one this fact is);
 * 3. none of either → `NONE`. An event whose recorded `txid` is another transaction's
 *    is never picked: it applied a different change onto the same pair.
 *
 * Why the txid and not "the latest event to the pair": the latest is right only when
 * the fact is translated before the row changes again. A row going A→B, B→A, A→B makes
 * the first A→B fact, translated late, read the second A→B event; both facts then build
 * the same natural key `subscription.plan_changed:<to>:<toPlanVersionId>:<effectiveAt>`
 * and `ON CONFLICT DO NOTHING` drops one real change. The txid ties each fact to its
 * own event regardless of when it is translated, so live translation is stable under
 * any relay lag, and the PR 5 backfill, which builds one synthetic fact per recorded
 * event with the fact's txid set to that event's recorded txid, resolves each synthetic
 * fact to the event it was built from and writes the same key the live relay wrote.
 *
 * @param input.events - The subscription's S38 events, any order
 * @param input.planVersionId - The fact's new plan version
 * @param input.billingOptionId - The fact's new billing option
 * @param input.factTxid - The fact's `txid` (`xid8` as text)
 * @returns The selection; see {@link AppliedChangeSelection}
 */
export function selectAppliedChange(input: {
    readonly events: readonly AppliedChangeEvent[];
    readonly planVersionId: string;
    readonly billingOptionId: string;
    readonly factTxid: string;
}): AppliedChangeSelection {
    const matching = input.events.filter(
        (event) =>
            stringChange(event.changes, 'plan_version_id', 'new') === input.planVersionId &&
            stringChange(event.changes, 'billing_option_id', 'new') === input.billingOptionId
    );
    const txidOf = (event: AppliedChangeEvent) =>
        stringChange(event.changes, SCHEDULED_CHANGE_TXID_FIELD, 'new');
    const anchored = matching.filter((event) => txidOf(event) === input.factTxid);
    if (anchored.length > 0) return exactlyOne(anchored);
    return exactlyOne(matching.filter((event) => txidOf(event) === null));
}

/**
 * HOS-2780 (`subscription.plan_changed` from S38): the applied change that moved the
 * subscription onto `planVersionId` / `billingOptionId` in the fact's own transaction,
 * read from the same `subscription.scheduled_change_applied` events as
 * {@link readAnchorInForceAt} and chosen by {@link selectAppliedChange} (D-16).
 *
 * - `effectiveAt`: the queued `effective_at` the event records, or the instant S38
 *   applied it for events written before HOS-2345.
 * - `planMigrationSubscriptionId`: the plan migration participant the event records
 *   (D-15), null for a subscriber's change and for events written before D-15.
 *
 * Returns the selection instead of throwing on `AMBIGUOUS`: billing does not know the
 * integration relay's errors; the integration read port turns it into
 * `IntegrationFactUndecidedError` (`APPLIED_CHANGE_AMBIGUOUS`).
 *
 * @param input.subscriptionId - The subscription S38 changed
 * @param input.planVersionId - The pair's new plan version
 * @param input.billingOptionId - The pair's new billing option
 * @param input.factTxid - The `txid` of the fact being translated (`xid8` as text)
 * @param input.executor - The caller's transaction
 * @returns The selection; see {@link AppliedChangeSelection}
 */
export async function readAppliedChange(input: {
    readonly subscriptionId: string;
    readonly planVersionId: string;
    readonly billingOptionId: string;
    readonly factTxid: string;
    readonly executor: DrizzleClient;
}): Promise<AppliedChangeSelection> {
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
    return selectAppliedChange({
        events,
        planVersionId: input.planVersionId,
        billingOptionId: input.billingOptionId,
        factTxid: input.factTxid
    });
}
