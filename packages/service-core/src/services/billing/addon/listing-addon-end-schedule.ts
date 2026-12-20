/**
 * The end of a per-listing recurring add-on when its listing leaves service (HOS-2669, owner
 * decision D12): the add-on is NOT cancelled at once. Its complement subscription goes to
 * `CANCEL_SCHEDULED` with its service end on the end of the paid period (the same state S11 uses),
 * and nothing is sent to the provider: a cancelled MercadoPago preapproval cannot be reactivated,
 * so cancelling it early would turn "the listing came back before the period ended" into a lost
 * purchase. When the listing returns before that date the row goes back to `ACTIVE`; when the date
 * arrives with the listing still out, S12 (`applyS12ToComplement`) withdraws the instance and the
 * preapproval is cancelled then, never earlier.
 *
 * A listing is out of service when it is archived, unpublished by billing, purged or gone.
 * Verticals owns that definition, so it arrives as a port; billing never reads listing state.
 */

import type { Clock } from '@repo/billing-verticals-contract';
import {
    addonInstances,
    addonVersions,
    and,
    asc,
    type DrizzleClient,
    desc,
    domainEvent,
    domainEventModel,
    eq,
    getDb,
    gt,
    inArray,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';

const logger = createLogger('listing-addon-end-schedule');

/** Whether a listing is out of service: archived, unpublished by billing, purged or deleted. */
export type ListingOutOfServicePort = (input: {
    readonly listingId: string;
}) => Promise<{ readonly outOfService: boolean }>;

/** What {@link scheduleListingAddonEnd} did. */
export type ScheduleListingAddonEndResult =
    | { readonly outcome: 'SCHEDULED'; readonly serviceEndsAt: Date }
    | { readonly outcome: 'ALREADY_SCHEDULED' }
    | { readonly outcome: 'NOT_APPLICABLE' }
    /** Live, but there is no paid period to honour (pending, in grace, paused, suspended). */
    | { readonly outcome: 'NOT_SCHEDULABLE' };

/** What {@link unscheduleListingAddonEnd} did. */
export type UnscheduleListingAddonEndResult =
    | { readonly outcome: 'UNSCHEDULED' }
    | { readonly outcome: 'NOT_SCHEDULED' }
    | { readonly outcome: 'NOT_OURS' }
    | { readonly outcome: 'PERIOD_ENDED' }
    | { readonly outcome: 'PROVIDER_CANCELLED' }
    | { readonly outcome: 'PRINCIPAL_NOT_ACTIVE' };

/** The reason the end-scheduling marker event carries, and the one that takes it back. */
const END_SCHEDULED_REASON = 'LISTING_ADDON_END_SCHEDULED';
const END_RESTORED_REASON = 'LISTING_ADDON_END_RESTORED';

/** What {@link lockListingAddon} found. */
type LockedListingAddon =
    | { readonly state: 'NOT_APPLICABLE' }
    | { readonly state: 'NOT_SCHEDULABLE' }
    | {
          readonly state: 'LOCKED';
          readonly instanceStatus: string;
          readonly complementId: string;
          readonly status: string;
          readonly userId: string | null;
          readonly vertical: string | null;
          readonly nextChargeAt: Date | null;
          readonly serviceEndsAt: Date | null;
      };

/** The instance and its complement, locked, when the instance is a live per-listing add-on. */
async function lockListingAddon(input: {
    readonly tx: DrizzleClient;
    readonly instanceId: string;
}): Promise<LockedListingAddon> {
    const { tx, instanceId } = input;
    const [instance] = await tx
        .select({
            status: addonInstances.status,
            complementSubscriptionId: addonInstances.complementSubscriptionId,
            scopeType: addonVersions.scopeType
        })
        .from(addonInstances)
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .where(eq(addonInstances.id, instanceId))
        .limit(1)
        .for('update', { of: addonInstances });
    if (
        !instance ||
        instance.scopeType !== 'LISTING' ||
        (instance.status !== 'ACTIVE' && instance.status !== 'PENDING_AUTHORIZATION')
    )
        return { state: 'NOT_APPLICABLE' };
    // An unpaid purchase has no period to honour, with or without a complement.
    if (instance.status === 'PENDING_AUTHORIZATION') return { state: 'NOT_SCHEDULABLE' };
    // A one-time or fixed-days add-on has no renewal: it runs to its own end.
    if (!instance.complementSubscriptionId) return { state: 'NOT_APPLICABLE' };
    const [complement] = await tx
        .select({
            class: subscriptions.class,
            status: subscriptions.status,
            userId: subscriptions.userId,
            vertical: subscriptions.vertical,
            nextChargeAt: subscriptions.nextChargeAt,
            serviceEndsAt: subscriptions.serviceEndsAt
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, instance.complementSubscriptionId))
        .limit(1)
        .for('update');
    if (!complement || complement.class !== 'COMPLEMENTO') return { state: 'NOT_APPLICABLE' };
    return {
        state: 'LOCKED',
        instanceStatus: instance.status,
        complementId: instance.complementSubscriptionId,
        status: complement.status,
        userId: complement.userId,
        vertical: complement.vertical,
        nextChargeAt: complement.nextChargeAt,
        serviceEndsAt: complement.serviceEndsAt
    };
}

/** Whether the latest marker of the instance says the listing leaving service scheduled its end. */
async function endScheduledByListing(input: {
    readonly tx: DrizzleClient;
    readonly instanceId: string;
}): Promise<boolean> {
    const [latest] = await input.tx
        .select({ reason: domainEvent.reason })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.eventType, 'addon_instance.status_changed'),
                eq(domainEvent.entityType, 'addon_instance'),
                eq(domainEvent.entityId, input.instanceId),
                inArray(domainEvent.reason, [END_SCHEDULED_REASON, END_RESTORED_REASON])
            )
        )
        .orderBy(desc(domainEvent.seq))
        .limit(1);
    return latest?.reason === END_SCHEDULED_REASON;
}

/** Whether the owner still holds an `ACTIVE` principal in the complement's vertical. */
async function principalActive(input: {
    readonly tx: DrizzleClient;
    readonly userId: string | null;
    readonly vertical: string | null;
}): Promise<boolean> {
    if (!input.userId || !input.vertical) return false;
    const [row] = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.vertical, input.vertical),
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.status, 'ACTIVE')
            )
        )
        .limit(1);
    return row !== undefined;
}

async function writeMarker(input: {
    readonly tx: DrizzleClient;
    readonly instanceId: string;
    readonly reason: string;
    readonly now: Date;
}): Promise<void> {
    await domainEventModel.insert({
        eventType: 'addon_instance.status_changed',
        entityType: 'addon_instance',
        entityId: input.instanceId,
        actorType: 'job',
        actorId: null,
        correlationId: crypto.randomUUID(),
        changes: [],
        reason: input.reason,
        occurredAt: input.now,
        tx: input.tx
    });
}

/** Whether OUR side already decided to cancel this subscription's preapproval (S11, A5, S12...). */
async function providerCancellationDecided(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
}): Promise<boolean> {
    const [event] = await input.tx
        .select({ id: domainEvent.id })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.eventType, 'subscription.provider_cancellation_decided'),
                eq(domainEvent.entityType, 'subscription'),
                eq(domainEvent.entityId, input.subscriptionId)
            )
        )
        .limit(1);
    return event !== undefined;
}

/**
 * Schedules the end of one live per-listing recurring add-on at the end of its paid period.
 * Writes only the complement row (`ACTIVE` to `CANCEL_SCHEDULED`, `service_ends_at` = the next
 * charge date, which is the end of the paid period); the add-on stays `ACTIVE` and keeps
 * covering, and the provider is not called. Idempotent.
 *
 * @param input.tx - The caller's transaction
 * @param input.instanceId - The add-on instance
 * @param input.now - The instant of the act
 * @returns `SCHEDULED` with the end date; `ALREADY_SCHEDULED`; `NOT_APPLICABLE` when the instance
 *   is not a live per-listing recurring one or its complement is not `ACTIVE` (pending, in grace,
 *   paused). A complement with no next charge date recorded has no paid period to wait for, so it
 *   ends at the next run (it stops charging rather than keeps charging with no end)
 */
export async function scheduleListingAddonEnd(input: {
    readonly tx: DrizzleClient;
    readonly instanceId: string;
    readonly now: Date;
}): Promise<ScheduleListingAddonEndResult> {
    const { tx, instanceId, now } = input;
    const locked = await lockListingAddon({ tx, instanceId });
    if (locked.state !== 'LOCKED') return { outcome: locked.state };
    if (locked.status === 'CANCEL_SCHEDULED') return { outcome: 'ALREADY_SCHEDULED' };
    if (locked.status !== 'ACTIVE') return { outcome: 'NOT_SCHEDULABLE' };
    if (!locked.nextChargeAt)
        logger.warn({ instanceId }, 'Per-listing add-on has no next charge date: ending it now');
    // A charge date already behind us means the period ended: the service ends at the next run.
    const serviceEndsAt =
        locked.nextChargeAt && locked.nextChargeAt.getTime() > now.getTime()
            ? locked.nextChargeAt
            : now;
    const [written] = await tx
        .update(subscriptions)
        .set({ status: 'CANCEL_SCHEDULED', serviceEndsAt, updatedAt: now })
        .where(and(eq(subscriptions.id, locked.complementId), eq(subscriptions.status, 'ACTIVE')))
        .returning({ id: subscriptions.id });
    if (!written) return { outcome: 'NOT_SCHEDULABLE' };
    // The marker is what lets a restore tell this end from one the owner or support chose.
    await writeMarker({ tx, instanceId, reason: END_SCHEDULED_REASON, now });
    return { outcome: 'SCHEDULED', serviceEndsAt };
}

/**
 * Takes back a scheduled end because the listing returned before the paid period ended. Only a
 * row WE scheduled is restored: one whose preapproval cancellation was already decided (S11, A5,
 * S12) is a real cancellation and stays as it is. After the period end the add-on is gone and
 * has to be bought again, so a due row is not restored either.
 *
 * @param input.tx - The caller's transaction
 * @param input.instanceId - The add-on instance
 * @param input.now - The instant of the act
 * @returns What was done
 */
export async function unscheduleListingAddonEnd(input: {
    readonly tx: DrizzleClient;
    readonly instanceId: string;
    readonly now: Date;
}): Promise<UnscheduleListingAddonEndResult> {
    const { tx, instanceId, now } = input;
    const locked = await lockListingAddon({ tx, instanceId });
    if (locked.state !== 'LOCKED' || locked.status !== 'CANCEL_SCHEDULED')
        return { outcome: 'NOT_SCHEDULED' };
    // Only an end WE scheduled is ours to take back: one the owner, support or the principal's
    // cancellation chose stays, whether or not it left a provider decision behind.
    if (!(await endScheduledByListing({ tx, instanceId }))) return { outcome: 'NOT_OURS' };
    if (!locked.serviceEndsAt || locked.serviceEndsAt.getTime() <= now.getTime())
        return { outcome: 'PERIOD_ENDED' };
    if (await providerCancellationDecided({ tx, subscriptionId: locked.complementId }))
        return { outcome: 'PROVIDER_CANCELLED' };
    // A restored listing must not revive an add-on whose base plan lapsed.
    if (!(await principalActive({ tx, userId: locked.userId, vertical: locked.vertical })))
        return { outcome: 'PRINCIPAL_NOT_ACTIVE' };
    const [written] = await tx
        .update(subscriptions)
        .set({ status: 'ACTIVE', serviceEndsAt: null, updatedAt: now })
        .where(
            and(
                eq(subscriptions.id, locked.complementId),
                eq(subscriptions.status, 'CANCEL_SCHEDULED'),
                gt(subscriptions.serviceEndsAt, now)
            )
        )
        .returning({ id: subscriptions.id });
    if (!written) return { outcome: 'NOT_SCHEDULED' };
    await writeMarker({ tx, instanceId, reason: END_RESTORED_REASON, now });
    return { outcome: 'UNSCHEDULED' };
}

/** Whether the complement of an add-on instance holds a decision to cancel the preapproval. */
export async function hasProviderCancellationDecision(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
}): Promise<boolean> {
    return providerCancellationDecided(input);
}

/** Counts of one {@link reconcileListingAddonEnds} pass. */
export interface ReconcileListingAddonEndsSummary {
    readonly examined: number;
    readonly scheduled: number;
    readonly unscheduled: number;
    readonly failed: number;
}

/**
 * Converges every live per-listing recurring add-on with the state of its listing: out of service
 * means its end is scheduled, back in service means a not yet due end is taken back. It reads the
 * listing, so it covers every way a listing leaves or returns (owner, support and automatic
 * archive, billing unpublish, reactivation, purge) without a hook on each one, and a failed row is
 * logged and retried by the next pass.
 *
 * @param input.limit - The page size: the pass walks the whole set page by page (by id), so no
 *   add-on is left unexamined however many precede it
 * @param ports - The clock and the listing state
 * @returns The counts of the pass
 */
export async function reconcileListingAddonEnds(
    input: { readonly limit: number; readonly db?: DrizzleClient },
    ports: { readonly clock: Clock; readonly listingOutOfService: ListingOutOfServicePort }
): Promise<ReconcileListingAddonEndsSummary> {
    const db = input.db ?? getDb();
    let examined = 0;
    let scheduled = 0;
    let unscheduled = 0;
    let failed = 0;
    let cursor: string | null = null;
    for (;;) {
        const rows: { id: string; listingId: string | null }[] = await db
            .select({ id: addonInstances.id, listingId: addonInstances.targetId })
            .from(addonInstances)
            .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
            .innerJoin(subscriptions, eq(subscriptions.id, addonInstances.complementSubscriptionId))
            .where(
                and(
                    eq(addonInstances.status, 'ACTIVE'),
                    eq(addonVersions.scopeType, 'LISTING'),
                    eq(subscriptions.class, 'COMPLEMENTO'),
                    inArray(subscriptions.status, ['ACTIVE', 'CANCEL_SCHEDULED']),
                    ...(cursor === null ? [] : [gt(addonInstances.id, cursor)])
                )
            )
            .orderBy(asc(addonInstances.id))
            .limit(input.limit);
        for (const row of rows) {
            examined++;
            if (!row.listingId) continue;
            try {
                const { outOfService } = await ports.listingOutOfService({
                    listingId: row.listingId
                });
                const now = ports.clock.now();
                const outcome = await db.transaction(async (tx) =>
                    outOfService
                        ? (await scheduleListingAddonEnd({ tx, instanceId: row.id, now })).outcome
                        : (await unscheduleListingAddonEnd({ tx, instanceId: row.id, now })).outcome
                );
                if (outcome === 'SCHEDULED') scheduled++;
                if (outcome === 'UNSCHEDULED') unscheduled++;
            } catch (error) {
                failed++;
                logger.error(
                    { error, instanceId: row.id },
                    'Listing add-on end reconciliation failed'
                );
            }
        }
        const last = rows[rows.length - 1];
        if (rows.length < input.limit || !last) break;
        cursor = last.id;
    }
    return { examined, scheduled, unscheduled, failed };
}
