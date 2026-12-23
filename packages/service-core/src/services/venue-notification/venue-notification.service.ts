/**
 * VenueNotificationSubscriptionService (HOS-2266): the tourist's side of the
 * venue notices ("Seguir" a venue, "Avisame" on one event) plus the owner's
 * follower counts.
 *
 * ## What it owns
 *
 * - follow / unfollow a venue (`venue_follow`);
 * - subscribe / unsubscribe to ONE event (`venue_event_subscription`);
 * - the tourist's one-call state of a venue page and the "Mi cuenta" list;
 * - the owner's exact follower counts (no ids, no emails).
 *
 * Following a venue and "Avisame" are independent actions: neither implies the
 * other (OQ-2). Neither touches favourites (`user_bookmarks`): owner decision D9.
 *
 * ## What it does NOT do
 *
 * It sends nothing. The notices are HOS-2267/2268/2269 and read the audience
 * through `venue-notification.audience.ts`.
 *
 * ## The plan gate
 *
 * Injected as a port ({@link IsNotificationsEnabled}) because service-core must
 * not import `apps/api`. It is asked on follow and subscribe (422
 * `NOTIFICATIONS_NOT_AVAILABLE`) and NEVER on unfollow, unsubscribe or reads: a
 * tourist can always leave, and a downgraded venue keeps its rows (the notice
 * jobs read the gate again at send time).
 *
 * ## Errors (see `apps/api/docs/error-contract.md`)
 *
 * - no real user: 401 `UNAUTHORIZED`;
 * - missing, unpublished or deleted venue, an event of another venue, an
 *   inactive event, a once-event already past: 404;
 * - the owner following their own venue or event: 422 `VALIDATION_ERROR`;
 * - "Avisame" on a one-off event whose reminder can no longer be sent (HOS-3207; a
 *   weekly event rolls to the following occurrence instead): 409 `ALREADY_EXISTS`
 *   with `reason: REMINDER_TOO_LATE` (the wire code is the reason, HOS-3195);
 * - gate `false`: 422 `VALIDATION_ERROR` with `reason: NOTIFICATIONS_NOT_AVAILABLE`;
 * - per-user technical cap: 403 `LIMIT_REACHED` with `{ limitKey, currentCount, maxAllowed }`;
 * - owner summary of a venue that is not the caller's: 404 (never 403); owner
 *   without the key: 403 `ENTITLEMENT_REQUIRED`, failing closed.
 *
 * The per-user caps are read and then written without a lock: they are
 * anti-abuse ceilings, so a burst may overshoot by the size of the burst, which
 * the route rate limit (60/min) bounds.
 *
 * @module services/venue-notification/service
 */
import {
    getDb,
    venueEventSubscriptions,
    venueEvents,
    venueFollows,
    venues,
    withTransaction
} from '@repo/db';
import {
    isVenueEventPast,
    PublicationStatusEnum,
    ServiceErrorCode,
    VENUE_EVENT_NOTIFICATIONS_ENTITLEMENT_KEY,
    VENUE_EVENT_REMINDER_TOO_LATE_REASON,
    VENUE_EVENT_SUBSCRIPTIONS_LIMIT_REACHED_REASON,
    VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP,
    VENUE_FOLLOWS_LIMIT_REACHED_REASON,
    VENUE_FOLLOWS_PER_USER_CAP,
    VENUE_NOTIFICATIONS_NOT_AVAILABLE_REASON,
    type VenueEventSubscriptionResult,
    type VenueFollowerSummary,
    type VenueFollowResult,
    type VenueNotificationMine,
    type VenueNotificationState
} from '@repo/schemas';
import {
    canReminderStillBeSent,
    classifyOccurrenceReminder,
    getLocalDateString
} from '@repo/utils';
import { and, count, countDistinct, desc, eq, isNull } from 'drizzle-orm';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import {
    isUniqueViolation,
    notFound,
    toErrorOutput
} from '../venue-guest-list/venue-guest-list.base';
import type {
    IsNotificationsEnabled,
    IsOwnerNotificationsEntitled
} from './venue-notification.ports';

const GUEST_ACTOR_ID = '00000000-0000-4000-8000-000000000000';

/** Constructor options of {@link VenueNotificationSubscriptionService}. */
export type VenueNotificationSubscriptionServiceConfig = ServiceConfig & {
    /** The plan gate. A missing port refuses every follow and subscribe (fail closed). */
    readonly isNotificationsEnabled?: IsNotificationsEnabled;
    /** Owner-side entitlement check for the summary. A missing port refuses (fail closed). */
    readonly isOwnerEntitled?: IsOwnerNotificationsEntitled;
    /** Injected clock (tests). */
    readonly now?: () => Date;
};

/** Venue columns the rules read. */
interface VenueRow {
    readonly id: string;
    readonly ownerId: string;
}

/** Event columns the rules read. */
interface EventRow {
    readonly id: string;
    readonly venueId: string;
    readonly isActive: boolean;
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    /** Weekday of a weekly event (Sunday = 0); read only where the reminder date is computed. */
    readonly weekday?: number | null;
    /** The one suspended occurrence; read only where the reminder date is computed. */
    readonly suspendedForDate?: string | null;
    readonly endTime: string | null;
    readonly startTime: string;
}

const hhmm = (time: string): string => time.slice(0, 5);

/** The tourist side and the owner counts of the venue notification subscriptions. */
export class VenueNotificationSubscriptionService {
    protected readonly logger: ServiceConfig['logger'];
    private readonly gate: IsNotificationsEnabled | undefined;
    private readonly ownerEntitled: IsOwnerNotificationsEntitled | undefined;
    private readonly clock: () => Date;

    constructor(config: VenueNotificationSubscriptionServiceConfig = {}) {
        this.logger = config.logger;
        this.gate = config.isNotificationsEnabled;
        this.ownerEntitled = config.isOwnerEntitled;
        this.clock = config.now ?? (() => new Date());
    }

    // ------------------------------------------------------------------
    // Guards
    // ------------------------------------------------------------------

    /**
     * A real, signed-in user. The guest actor carries a real-looking UUID, so it is
     * recognised by that fixed value. Roles are never read (G6: a role never decides).
     */
    private requireUser(actor: Actor): void {
        if (!actor.id || actor.id === GUEST_ACTOR_ID) {
            throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
        }
    }

    /** A published, live venue; anything else is a 404. */
    private async requirePublishedVenue(venueId: string): Promise<VenueRow> {
        const [venue] = await getDb()
            .select({
                id: venues.id,
                ownerId: venues.ownerId,
                deletedAt: venues.deletedAt,
                publicationStatus: venues.publicationStatus
            })
            .from(venues)
            .where(eq(venues.id, venueId))
            .limit(1);
        if (
            !venue ||
            venue.deletedAt ||
            venue.publicationStatus !== PublicationStatusEnum.PUBLISHED
        ) {
            throw notFound('venue');
        }
        return { id: venue.id, ownerId: venue.ownerId };
    }

    /** A venue that exists and is not deleted, whatever its publication state (leaving is always allowed). */
    private async requireExistingVenue(venueId: string): Promise<VenueRow> {
        const [venue] = await getDb()
            .select({ id: venues.id, ownerId: venues.ownerId, deletedAt: venues.deletedAt })
            .from(venues)
            .where(eq(venues.id, venueId))
            .limit(1);
        if (!venue || venue.deletedAt) throw notFound('venue');
        return { id: venue.id, ownerId: venue.ownerId };
    }

    /** An event that belongs to the venue; anything else is a 404. */
    private async requireVenueEvent(input: {
        readonly venueId: string;
        readonly eventId: string;
    }): Promise<EventRow> {
        const [event] = await getDb()
            .select({
                id: venueEvents.id,
                venueId: venueEvents.venueId,
                isActive: venueEvents.isActive,
                recurrence: venueEvents.recurrence,
                date: venueEvents.date,
                weekday: venueEvents.weekday,
                suspendedForDate: venueEvents.suspendedForDate,
                endTime: venueEvents.endTime,
                startTime: venueEvents.startTime
            })
            .from(venueEvents)
            .where(and(eq(venueEvents.id, input.eventId), eq(venueEvents.venueId, input.venueId)))
            .limit(1);
        if (!event) throw notFound('venueEvent');
        return event as EventRow;
    }

    private isPast(event: EventRow): boolean {
        return isVenueEventPast({
            event: {
                recurrence: event.recurrence,
                date: event.date,
                startTime: hhmm(event.startTime),
                endTime: event.endTime ? hhmm(event.endTime) : null
            },
            now: this.clock()
        });
    }

    private rejectOwner(input: { readonly actor: Actor; readonly venue: VenueRow }): void {
        if (input.venue.ownerId === input.actor.id) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'The owner cannot follow their own venue',
                { reason: 'OWNER_CANNOT_FOLLOW' }
            );
        }
    }

    /** Reads the gate for one venue. Anything but an explicit `true` is `false`. */
    private async gateAllows(venueId: string): Promise<boolean> {
        if (!this.gate) return false;
        try {
            const map = await this.gate({ venueIds: [venueId] });
            return map.get(venueId) === true;
        } catch (error) {
            this.logger?.error({ err: error, venueId }, 'venue notification gate failed');
            return false;
        }
    }

    private async requireGate(venueId: string): Promise<void> {
        if (!(await this.gateAllows(venueId))) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'Notifications are not available for this venue',
                { reason: VENUE_NOTIFICATIONS_NOT_AVAILABLE_REASON },
                VENUE_NOTIFICATIONS_NOT_AVAILABLE_REASON
            );
        }
    }

    // ------------------------------------------------------------------
    // Follow
    // ------------------------------------------------------------------

    /**
     * Follows a venue. Idempotent: an active follow is a no-op, a closed one is
     * reactivated, otherwise a row is created.
     *
     * @param input.actor - A signed-in user who is not the venue owner.
     * @param input.venueId - The venue.
     * @returns `{ following: true }`.
     */
    async followVenue(input: {
        readonly actor: Actor;
        readonly venueId: string;
    }): Promise<ServiceOutput<VenueFollowResult>> {
        try {
            this.requireUser(input.actor);
            const venue = await this.requirePublishedVenue(input.venueId);
            this.rejectOwner({ actor: input.actor, venue });
            await this.requireGate(venue.id);
            const userId = input.actor.id;
            const db = getDb();
            const [live] = await db
                .select({ id: venueFollows.id })
                .from(venueFollows)
                .where(
                    and(
                        eq(venueFollows.userId, userId),
                        eq(venueFollows.venueId, venue.id),
                        isNull(venueFollows.deletedAt)
                    )
                )
                .limit(1);
            if (live) return { data: { following: true } };

            const [{ total } = { total: 0 }] = await db
                .select({ total: count() })
                .from(venueFollows)
                .where(and(eq(venueFollows.userId, userId), isNull(venueFollows.deletedAt)));
            if (total >= VENUE_FOLLOWS_PER_USER_CAP) {
                throw new ServiceError(
                    ServiceErrorCode.LIMIT_REACHED,
                    'Follow limit reached',
                    {
                        limitKey: 'venue_follows_per_user',
                        currentCount: total,
                        maxAllowed: VENUE_FOLLOWS_PER_USER_CAP
                    },
                    VENUE_FOLLOWS_LIMIT_REACHED_REASON
                );
            }
            try {
                await withTransaction(async (tx) => {
                    const [closed] = await tx
                        .select({ id: venueFollows.id })
                        .from(venueFollows)
                        .where(
                            and(eq(venueFollows.userId, userId), eq(venueFollows.venueId, venue.id))
                        )
                        .orderBy(desc(venueFollows.createdAt))
                        .limit(1);
                    if (closed) {
                        await tx
                            .update(venueFollows)
                            .set({
                                deletedAt: null,
                                deletedById: null,
                                updatedAt: this.clock(),
                                updatedById: userId
                            })
                            .where(eq(venueFollows.id, closed.id));
                        return;
                    }
                    await tx.insert(venueFollows).values({
                        userId,
                        venueId: venue.id,
                        createdById: userId,
                        updatedById: userId
                    });
                });
            } catch (error) {
                // A parallel PUT won the race for the partial unique index: same outcome.
                if (!isUniqueViolation(error)) throw error;
            }
            return { data: { following: true } };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /**
     * Stops following a venue. Idempotent and NEVER asks the gate: a tourist can
     * always leave, even when the venue plan no longer sends notices.
     *
     * @param input.actor - A signed-in user.
     * @param input.venueId - The venue (404 only when it does not exist).
     * @returns `{ following: false }`.
     */
    async unfollowVenue(input: {
        readonly actor: Actor;
        readonly venueId: string;
    }): Promise<ServiceOutput<VenueFollowResult>> {
        try {
            this.requireUser(input.actor);
            const venue = await this.requireExistingVenue(input.venueId);
            const at = this.clock();
            await getDb()
                .update(venueFollows)
                .set({ deletedAt: at, deletedById: input.actor.id, updatedAt: at })
                .where(
                    and(
                        eq(venueFollows.userId, input.actor.id),
                        eq(venueFollows.venueId, venue.id),
                        isNull(venueFollows.deletedAt)
                    )
                );
            return { data: { following: false } };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    // ------------------------------------------------------------------
    // "Avisame"
    // ------------------------------------------------------------------

    /**
     * "Avisame": subscribes to ONE event of a venue. Idempotent. Independent of
     * following the venue. `remind_for_date` is the first occurrence whose reminder
     * can still be sent (HOS-3207: a weekly event too late this week takes the
     * following one); a re-armed closed row recomputes it and clears `reminded_at`.
     *
     * @param input.actor - A signed-in user who is not the venue owner.
     * @param input.venueId - The venue.
     * @param input.eventId - An active, not-past event of that venue.
     * @returns `{ subscribed: true, reminderDate }`.
     */
    async subscribeToEvent(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly eventId: string;
    }): Promise<ServiceOutput<VenueEventSubscriptionResult>> {
        try {
            this.requireUser(input.actor);
            const venue = await this.requirePublishedVenue(input.venueId);
            const event = await this.requireVenueEvent({
                venueId: venue.id,
                eventId: input.eventId
            });
            if (!event.isActive || this.isPast(event)) throw notFound('venueEvent');
            this.rejectOwner({ actor: input.actor, venue });
            await this.requireGate(venue.id);
            const userId = input.actor.id;
            const db = getDb();
            const now = this.clock();
            const [live] = await db
                .select({
                    id: venueEventSubscriptions.id,
                    remindForDate: venueEventSubscriptions.remindForDate,
                    remindedAt: venueEventSubscriptions.remindedAt,
                    createdAt: venueEventSubscriptions.createdAt
                })
                .from(venueEventSubscriptions)
                .where(
                    and(
                        eq(venueEventSubscriptions.userId, userId),
                        eq(venueEventSubscriptions.venueEventId, event.id),
                        isNull(venueEventSubscriptions.deletedAt)
                    )
                )
                .limit(1);
            // A stale row will never send again: it is re-armed below, not kept.
            const stale = live !== undefined && this.isStaleWeekly({ event, row: live, now });
            if (live && !stale) {
                return {
                    data: {
                        subscribed: true,
                        reminderDate: this.reminderDateOf({ event, row: live, now })
                    }
                };
            }
            // HOS-3207: a repeated PUT of an existing subscriber stays idempotent (above);
            // only a NEW offer is judged by the rule the reminder job applies. A one-off event the
            // job would discard is not offered; a weekly one takes the following occurrence.
            const deliverable = canReminderStillBeSent({
                recurrence: event.recurrence,
                date: event.date,
                weekday: event.weekday ?? null,
                startTime: hhmm(event.startTime),
                suspendedForDate: event.suspendedForDate,
                now,
                notificationsEntitled: true
            });
            if (!deliverable.sendable) {
                throw new ServiceError(
                    ServiceErrorCode.ALREADY_EXISTS,
                    'The reminder of this event can no longer be sent',
                    { reason: VENUE_EVENT_REMINDER_TOO_LATE_REASON },
                    VENUE_EVENT_REMINDER_TOO_LATE_REASON
                );
            }

            // A stale row being re-armed is already counted.
            const total = live ? 0 : await this.countActiveSubscriptions(userId);
            if (total >= VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP) {
                throw new ServiceError(
                    ServiceErrorCode.LIMIT_REACHED,
                    'Event subscription limit reached',
                    {
                        limitKey: 'venue_event_subscriptions_per_user',
                        currentCount: total,
                        maxAllowed: VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP
                    },
                    VENUE_EVENT_SUBSCRIPTIONS_LIMIT_REACHED_REASON
                );
            }
            const remindForDate = deliverable.occurrenceDate;
            try {
                await withTransaction(async (tx) => {
                    const [closed] = await tx
                        .select({ id: venueEventSubscriptions.id })
                        .from(venueEventSubscriptions)
                        .where(
                            and(
                                eq(venueEventSubscriptions.userId, userId),
                                eq(venueEventSubscriptions.venueEventId, event.id)
                            )
                        )
                        .orderBy(desc(venueEventSubscriptions.createdAt))
                        .limit(1);
                    if (closed) {
                        // A new cycle: the previous reminder state must not leak into it.
                        await tx
                            .update(venueEventSubscriptions)
                            .set({
                                deletedAt: null,
                                deletedById: null,
                                remindForDate,
                                remindedAt: null,
                                updatedAt: this.clock(),
                                updatedById: userId
                            })
                            .where(eq(venueEventSubscriptions.id, closed.id));
                        return;
                    }
                    await tx.insert(venueEventSubscriptions).values({
                        userId,
                        venueId: venue.id,
                        venueEventId: event.id,
                        remindForDate,
                        createdById: userId,
                        updatedById: userId
                    });
                });
            } catch (error) {
                if (!isUniqueViolation(error)) throw error;
            }
            return { data: { subscribed: true, reminderDate: remindForDate } };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /**
     * Whether a live WEEKLY row will never send again: the job closed it without a mail
     * (a sent one is soft-deleted), its date passed, or its date is suspended and out of
     * time (the job closes it and never rolls it, HOS-2267 AC-15).
     */
    private isStaleWeekly(input: {
        readonly event: Pick<EventRow, 'recurrence' | 'startTime' | 'suspendedForDate'>;
        readonly row: {
            readonly remindForDate?: string | null;
            readonly remindedAt?: Date | null;
            readonly createdAt: Date;
        };
        readonly now: Date;
    }): boolean {
        const { event, row, now } = input;
        if (event.recurrence !== 'weekly') return false;
        if (row.remindedAt) return true;
        const stored = row.remindForDate ?? null;
        if (stored === null) return false;
        if (stored < getLocalDateString({ instant: now })) return true;
        return (
            stored === event.suspendedForDate &&
            classifyOccurrenceReminder({
                date: stored,
                startTime: hhmm(event.startTime),
                now,
                subscribedAt: row.createdAt
            }) === 'discard'
        );
    }

    /**
     * The day a live subscription's reminder is for, or `null` when unknown or unsendable.
     * A sent one-off keeps its stored date; a pending row is judged like the job does it.
     */
    private reminderDateOf(input: {
        readonly event: Pick<EventRow, 'recurrence' | 'date' | 'weekday' | 'startTime'>;
        readonly row: {
            readonly remindForDate?: string | null;
            readonly remindedAt?: Date | null;
            readonly createdAt: Date;
        };
        readonly now: Date;
    }): string | null {
        const { event, row } = input;
        if (row.remindedAt) return row.remindForDate ?? event.date;
        const verdict = this.judgePending(input);
        return verdict.sendable ? verdict.occurrenceDate : null;
    }

    /** {@link canReminderStillBeSent} for a pending row, on the date it targets. */
    private judgePending(input: {
        readonly event: Pick<EventRow, 'recurrence' | 'date' | 'weekday' | 'startTime'>;
        readonly row: { readonly remindForDate?: string | null; readonly createdAt: Date };
        readonly now: Date;
    }): ReturnType<typeof canReminderStillBeSent> {
        const { event, row, now } = input;
        const today = getLocalDateString({ instant: now });
        const stored = row.remindForDate ?? null;
        return canReminderStillBeSent({
            recurrence: event.recurrence,
            date: event.date,
            weekday: event.weekday ?? null,
            startTime: hhmm(event.startTime),
            // A one-off always reads its own date; a past weekly target is ignored.
            occurrenceDate:
                event.recurrence === 'weekly' && stored !== null && stored >= today ? stored : null,
            now,
            subscribedAt: row.createdAt,
            notificationsEntitled: true
        });
    }

    /**
     * Cancels "Avisame". Idempotent and NEVER asks the gate.
     *
     * @param input.actor - A signed-in user.
     * @param input.venueId - The venue (404 when it does not exist).
     * @param input.eventId - The event (404 when it is not of that venue).
     * @returns `{ subscribed: false }`.
     */
    async unsubscribeFromEvent(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly eventId: string;
    }): Promise<ServiceOutput<VenueEventSubscriptionResult>> {
        try {
            this.requireUser(input.actor);
            const venue = await this.requireExistingVenue(input.venueId);
            const event = await this.requireVenueEvent({
                venueId: venue.id,
                eventId: input.eventId
            });
            const at = this.clock();
            await getDb()
                .update(venueEventSubscriptions)
                .set({ deletedAt: at, deletedById: input.actor.id, updatedAt: at })
                .where(
                    and(
                        eq(venueEventSubscriptions.userId, input.actor.id),
                        eq(venueEventSubscriptions.venueEventId, event.id),
                        isNull(venueEventSubscriptions.deletedAt)
                    )
                );
            return { data: { subscribed: false } };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /**
     * Active subscriptions of a user whose event is not past. A past one-off
     * event is inert (no notice will ever leave for it), so it must not eat the cap.
     */
    private async countActiveSubscriptions(userId: string): Promise<number> {
        const rows = await getDb()
            .select({
                recurrence: venueEvents.recurrence,
                date: venueEvents.date,
                endTime: venueEvents.endTime,
                startTime: venueEvents.startTime
            })
            .from(venueEventSubscriptions)
            .innerJoin(venueEvents, eq(venueEvents.id, venueEventSubscriptions.venueEventId))
            .where(
                and(
                    eq(venueEventSubscriptions.userId, userId),
                    isNull(venueEventSubscriptions.deletedAt)
                )
            );
        return rows.filter(
            (row: Pick<EventRow, 'recurrence' | 'date' | 'endTime' | 'startTime'>) =>
                !this.isPast({ ...row, id: '', venueId: '', isActive: true })
        ).length;
    }

    // ------------------------------------------------------------------
    // Reads
    // ------------------------------------------------------------------

    /**
     * The actor's state on one venue page, in ONE call: whether they follow it and
     * which of its events they asked to be told about.
     *
     * @param input.actor - A signed-in user.
     * @param input.venueId - A published venue (404 otherwise).
     */
    async getNotificationState(input: {
        readonly actor: Actor;
        readonly venueId: string;
    }): Promise<ServiceOutput<VenueNotificationState>> {
        try {
            this.requireUser(input.actor);
            const venue = await this.requirePublishedVenue(input.venueId);
            const db = getDb();
            const [follow] = await db
                .select({ id: venueFollows.id })
                .from(venueFollows)
                .where(
                    and(
                        eq(venueFollows.userId, input.actor.id),
                        eq(venueFollows.venueId, venue.id),
                        isNull(venueFollows.deletedAt)
                    )
                )
                .limit(1);
            const now = this.clock();
            const rows = await db
                .select({
                    eventId: venueEventSubscriptions.venueEventId,
                    createdAt: venueEventSubscriptions.createdAt,
                    remindedAt: venueEventSubscriptions.remindedAt,
                    remindForDate: venueEventSubscriptions.remindForDate,
                    recurrence: venueEvents.recurrence,
                    date: venueEvents.date,
                    weekday: venueEvents.weekday,
                    startTime: venueEvents.startTime,
                    suspendedForDate: venueEvents.suspendedForDate
                })
                .from(venueEventSubscriptions)
                .innerJoin(venueEvents, eq(venueEvents.id, venueEventSubscriptions.venueEventId))
                .where(
                    and(
                        eq(venueEventSubscriptions.userId, input.actor.id),
                        eq(venueEventSubscriptions.venueId, venue.id),
                        isNull(venueEventSubscriptions.deletedAt)
                    )
                );
            // HOS-3207: the server is the authority for "Te avisamos".
            // - A stale WEEKLY row ({@link isStaleWeekly}) is not subscribed.
            // - A once row that was reminded (sent) stays subscribed and cancellable.
            // - A pending once row the job would now discard is flagged `unsendableEventIds`;
            //   a weekly one rolls to the following occurrence and stays subscribed.
            const subscribedEventIds: string[] = [];
            const unsendableEventIds: string[] = [];
            const reminderDates: Record<string, string> = {};
            for (const row of rows) {
                if (this.isStaleWeekly({ event: row, row, now })) continue;
                if (row.remindedAt !== null) {
                    subscribedEventIds.push(row.eventId);
                    const sentFor = row.remindForDate ?? row.date;
                    if (sentFor) reminderDates[row.eventId] = sentFor;
                    continue;
                }
                const verdict = this.judgePending({ event: row, row, now });
                if (verdict.sendable) {
                    subscribedEventIds.push(row.eventId);
                    reminderDates[row.eventId] = verdict.occurrenceDate;
                } else {
                    unsendableEventIds.push(row.eventId);
                }
            }
            return {
                data: {
                    following: Boolean(follow),
                    subscribedEventIds,
                    unsendableEventIds,
                    reminderDates
                }
            };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /**
     * "Mi cuenta": the actor's follows and "Avisame" rows, each with `paused`
     * (the venue does not send today). Reading never asks to leave anything out
     * for the gate: a paused row is shown as paused. Venues that were deleted and
     * one-off events already past are not listed.
     *
     * @param input.actor - A signed-in user.
     */
    async listMine(input: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<VenueNotificationMine>> {
        try {
            this.requireUser(input.actor);
            const db = getDb();
            const follows = await db
                .select({
                    id: venueFollows.id,
                    venueId: venues.id,
                    venueName: venues.name,
                    venueSlug: venues.slug,
                    createdAt: venueFollows.createdAt
                })
                .from(venueFollows)
                .innerJoin(venues, eq(venues.id, venueFollows.venueId))
                .where(
                    and(
                        eq(venueFollows.userId, input.actor.id),
                        isNull(venueFollows.deletedAt),
                        isNull(venues.deletedAt)
                    )
                )
                .orderBy(desc(venueFollows.createdAt))
                .limit(VENUE_FOLLOWS_PER_USER_CAP);
            const subscriptions = await db
                .select({
                    id: venueEventSubscriptions.id,
                    venueId: venues.id,
                    venueName: venues.name,
                    venueSlug: venues.slug,
                    eventId: venueEvents.id,
                    eventTitle: venueEvents.title,
                    recurrence: venueEvents.recurrence,
                    date: venueEvents.date,
                    weekday: venueEvents.weekday,
                    startTime: venueEvents.startTime,
                    endTime: venueEvents.endTime,
                    createdAt: venueEventSubscriptions.createdAt
                })
                .from(venueEventSubscriptions)
                .innerJoin(venueEvents, eq(venueEvents.id, venueEventSubscriptions.venueEventId))
                .innerJoin(venues, eq(venues.id, venueEventSubscriptions.venueId))
                .where(
                    and(
                        eq(venueEventSubscriptions.userId, input.actor.id),
                        isNull(venueEventSubscriptions.deletedAt),
                        isNull(venues.deletedAt)
                    )
                )
                .orderBy(desc(venueEventSubscriptions.createdAt))
                .limit(VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP);
            const current = subscriptions.filter(
                (row: (typeof subscriptions)[number]) =>
                    !this.isPast({
                        id: row.eventId,
                        venueId: row.venueId,
                        isActive: true,
                        recurrence: row.recurrence,
                        date: row.date,
                        endTime: row.endTime,
                        startTime: row.startTime
                    })
            );
            const venueIds = [
                ...new Set([
                    ...follows.map((row: { venueId: string }) => row.venueId),
                    ...current.map((row: { venueId: string }) => row.venueId)
                ])
            ];
            const enabled = await this.gateMap(venueIds);
            return {
                data: {
                    follows: follows.map((row: (typeof follows)[number]) => ({
                        id: row.id,
                        venueId: row.venueId,
                        venueName: row.venueName,
                        venueSlug: row.venueSlug,
                        paused: enabled.get(row.venueId) !== true,
                        createdAt: row.createdAt
                    })),
                    eventSubscriptions: current.map((row: (typeof current)[number]) => ({
                        id: row.id,
                        venueId: row.venueId,
                        venueName: row.venueName,
                        venueSlug: row.venueSlug,
                        eventId: row.eventId,
                        eventTitle: row.eventTitle,
                        recurrence: row.recurrence,
                        date: row.date,
                        weekday: row.weekday,
                        startTime: hhmm(row.startTime),
                        paused: enabled.get(row.venueId) !== true,
                        createdAt: row.createdAt
                    }))
                }
            };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /** Reads the gate for several venues. Fail closed: an error yields an empty (all-false) map. */
    private async gateMap(venueIds: readonly string[]): Promise<ReadonlyMap<string, boolean>> {
        if (venueIds.length === 0 || !this.gate) return new Map();
        try {
            return await this.gate({ venueIds });
        } catch (error) {
            this.logger?.error({ err: error }, 'venue notification gate failed');
            return new Map();
        }
    }

    // ------------------------------------------------------------------
    // Owner
    // ------------------------------------------------------------------

    /**
     * The venue owner's exact counts: active followers and distinct "Avisame"
     * subscribers. Two numbers, no ids, no emails (OQ-4: exact, no floor).
     *
     * @param input.actor - The venue owner. Anyone else gets a 404, never a 403.
     * @param input.venueId - The venue.
     * @throws via output: 403 `ENTITLEMENT_REQUIRED` when the owner's plan lacks the key (fail closed).
     */
    async getOwnerFollowerSummary(input: {
        readonly actor: Actor;
        readonly venueId: string;
    }): Promise<ServiceOutput<VenueFollowerSummary>> {
        try {
            this.requireUser(input.actor);
            const venue = await this.requireExistingVenue(input.venueId);
            if (venue.ownerId !== input.actor.id) throw notFound('venue');
            if (!(await this.ownerHasKey(venue.ownerId))) {
                throw new ServiceError(
                    ServiceErrorCode.ENTITLEMENT_REQUIRED,
                    'Entitlement required',
                    { entitlementKey: VENUE_EVENT_NOTIFICATIONS_ENTITLEMENT_KEY }
                );
            }
            const db = getDb();
            const [followers] = await db
                .select({ total: count() })
                .from(venueFollows)
                .where(and(eq(venueFollows.venueId, venue.id), isNull(venueFollows.deletedAt)));
            const [subscribers] = await db
                .select({ total: countDistinct(venueEventSubscriptions.userId) })
                .from(venueEventSubscriptions)
                .where(
                    and(
                        eq(venueEventSubscriptions.venueId, venue.id),
                        isNull(venueEventSubscriptions.deletedAt)
                    )
                );
            return {
                data: {
                    followers: Number(followers?.total ?? 0),
                    eventSubscribers: Number(subscribers?.total ?? 0)
                }
            };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    private async ownerHasKey(ownerId: string): Promise<boolean> {
        if (!this.ownerEntitled) return false;
        try {
            return (await this.ownerEntitled({ ownerId })) === true;
        } catch (error) {
            this.logger?.error({ err: error, ownerId }, 'owner entitlement check failed');
            return false;
        }
    }
}
