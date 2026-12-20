/**
 * The algorithm of the `venue-event-change-notices` job (HOS-2269, spec 6.4).
 *
 * Every five minutes it finds events whose material state was edited more than
 * 15 minutes ago (`change_touched_at`), compares them with what the subscribers
 * were last told (`notified_snapshot`) and queues ONE mail per subscriber in the
 * common outbox. Each event runs in its own transaction, locked with
 * `FOR UPDATE SKIP LOCKED`, so two overlapping runs cannot both announce it.
 *
 * All I/O goes through {@link VenueEventChangeNoticePorts} so the decisions are
 * testable without a database; {@link createDefaultVenueEventChangeNoticePorts}
 * wires the real ones.
 *
 * Rules that are NOT free choices (owner decisions, spec 6.4 and 6.8):
 * - silence window {@link VENUE_EVENT_CHANGE_DEBOUNCE_MS}: every edit restarts it;
 * - cooldown {@link VENUE_EVENT_CHANGE_COOLDOWN_MS} between notices of one event,
 *   ONLY for a pure `rescheduled`: a suspension and a resumption always notify;
 * - a PARKED event (`is_active = false`) generates no notice: the snapshot advances in
 *   silence, so reactivating it never flushes changes made while it was parked
 *   (owner, 20/12/2026, HOS-2269);
 * - a finished event advances the snapshot in silence;
 * - the plan gate is read right before enqueueing, and anything but an explicit
 *   `true` (including a missing entry) advances the snapshot in silence: no
 *   notice is ever delivered retroactively when the venue pays again;
 * - an opted-out user is skipped, not marked (the notice is per event, not per row);
 * - the suspension notice of a WEEKLY event carries a signed «Avisame para la próxima fecha»
 *   link that dies when the next date starts (HOS-2267 OQ-6, owner, 20/12/2026).
 *
 * @module utils/venue-notifications/venue-event-change-notices
 */
import { buildEmailDedupKey, buildScheduleOccurrence } from '@repo/db';
import { NotificationType, VenueEventChangedPayloadSchema } from '@repo/notifications';
import {
    computeNextOccurrence,
    deriveChangeKind,
    getLocalDateString,
    materialState,
    occurrenceStartInstant,
    parseMaterialSnapshot,
    type VenueEventMaterialState
} from '@repo/utils';
import { apiLogger } from '../logger';
import type { VenueNotificationGateVenue } from './gate';
import { createVenueEventRearmToken, createVenueNotificationToken } from './unsubscribe-token';

/** Silence needed after the last material edit before the notice goes out (owner, 16/11/2026). */
export const VENUE_EVENT_CHANGE_DEBOUNCE_MS = 15 * 60_000;

/** Wait between two notices of ONE event, for date and time changes only (owner, 16/11/2026). */
export const VENUE_EVENT_CHANGE_COOLDOWN_MS = 2 * 3_600_000;

/** Most events one run reads; the next run (5 minutes later) picks up the rest. */
export const VENUE_EVENT_CHANGE_SCAN_LIMIT = 500;

/** Subscribers read per page of the audience reader. */
export const VENUE_EVENT_CHANGE_AUDIENCE_PAGE = 200;

/** Locales a notice can be written in. */
type NoticeLocale = 'es' | 'en' | 'pt';

/** An event whose material state is waiting to be announced, with its venue. */
export interface ChangeCandidateEvent {
    readonly eventId: string;
    readonly title: string;
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
    readonly startTime: string;
    readonly endTime: string | null;
    readonly suspendedForDate: string | null;
    /** `false` while the owner has the event parked: nothing is announced then. */
    readonly isActive: boolean;
    /** The jsonb `notified_snapshot` column, unvalidated. */
    readonly notifiedSnapshot: unknown;
    readonly changeTouchedAt: Date;
    readonly lastChangeNoticeAt: Date | null;
    readonly venue: VenueNotificationGateVenue & { readonly name: string; readonly slug: string };
}

/** One live "Avisame" row of the event. */
export interface ChangeSubscriber {
    readonly userId: string;
    readonly subscriptionId: string;
}

/** The recipient facts read when a notice is queued. */
export interface ChangeRecipient {
    readonly email: string | null;
    readonly locale: NoticeLocale;
    readonly deleted: boolean;
}

/** One mail to queue. */
export interface EnqueueChangeNoticeInput {
    readonly userId: string;
    readonly recipientEmail: string;
    readonly payload: Record<string, unknown>;
    readonly dedupKey: string;
    readonly sendAfter: Date;
}

/** What the event's transaction can do: everything shares ONE transaction. */
export interface VenueEventChangeTransaction {
    readonly event: ChangeCandidateEvent;
    /** One page of the live subscriptions, user id ascending. */
    readonly listSubscribers: (input: {
        readonly afterId?: string;
        readonly limit: number;
    }) => Promise<{
        readonly subscribers: readonly ChangeSubscriber[];
        readonly nextAfterId: string | null;
    }>;
    readonly enqueue: (input: EnqueueChangeNoticeInput) => Promise<{ readonly enqueued: boolean }>;
    /**
     * Advances `notified_snapshot` and clears `change_touched_at`. A
     * `lastChangeNoticeAt` is written only when a notice really went out.
     */
    readonly settle: (input: {
        readonly snapshot: VenueEventMaterialState;
        readonly lastChangeNoticeAt: Date | null;
    }) => Promise<void>;
    /** Clears `change_touched_at` only (nothing to announce). */
    readonly clearTouched: () => Promise<void>;
}

/** The I/O the job needs. */
export interface VenueEventChangeNoticePorts {
    /** Ids of events whose last material edit is at or before `cutoff`. */
    readonly listCandidateEventIds: (input: {
        readonly cutoff: Date;
        readonly limit: number;
    }) => Promise<readonly string[]>;
    /**
     * Locks the event (`FOR UPDATE SKIP LOCKED`), re-checks it is still a
     * candidate and runs `fn` in that transaction. `null` when another run
     * holds the row or it stopped being a candidate.
     */
    readonly withLockedEvent: <T>(
        input: { readonly eventId: string; readonly cutoff: Date },
        fn: (tx: VenueEventChangeTransaction) => Promise<T>
    ) => Promise<T | null>;
    /** Plan gate. */
    readonly readGate: (input: {
        readonly venues: readonly VenueNotificationGateVenue[];
    }) => Promise<Map<string, boolean>>;
    /** Recipients by user id. A missing id means the account does not exist. */
    readonly readRecipients: (input: {
        readonly userIds: readonly string[];
    }) => Promise<ReadonlyMap<string, ChangeRecipient>>;
    /** `PreferenceService.shouldSendNotification(userId, VENUE_EVENT_CHANGED)`. */
    readonly shouldSend: (input: { readonly userId: string }) => Promise<boolean>;
}

/** Counters of one run. */
export interface VenueEventChangeNoticesResult {
    readonly considered: number;
    /** Events that queued at least one mail. */
    readonly notified: number;
    /** Mails queued. */
    readonly enqueued: number;
    /** Mails whose dedup key already existed. */
    readonly deduped: number;
    /** Events another run held or that stopped being candidates. */
    readonly skippedLocked: number;
    /** Back at the snapshot: nothing to announce. */
    readonly unchanged: number;
    /** A pure reschedule inside the 2 hour cooldown (left untouched). */
    readonly coolingDown: number;
    /** The event is over: snapshot advanced in silence. */
    readonly finished: number;
    /** The plan does not hold the key: snapshot advanced in silence. */
    readonly noGate: number;
    /** The event is parked (`is_active = false`): snapshot advanced in silence. */
    readonly parked: number;
    /** Candidate without a readable snapshot: it is set to the current state. */
    readonly noSnapshot: number;
    readonly skippedOptOut: number;
    readonly skippedNoRecipient: number;
    readonly errors: number;
}

/** Input of {@link runVenueEventChangeNotices}. */
export interface RunVenueEventChangeNoticesInput {
    readonly now: Date;
    readonly ports: VenueEventChangeNoticePorts;
}

type EventOutcome = Partial<
    Record<
        | 'notified'
        | 'enqueued'
        | 'deduped'
        | 'unchanged'
        | 'coolingDown'
        | 'finished'
        | 'noGate'
        | 'parked'
        | 'noSnapshot'
        | 'skippedOptOut'
        | 'skippedNoRecipient',
        number
    >
>;

function toHourMinute(value: string): string {
    return value.slice(0, 5);
}

function scheduleOf(state: VenueEventMaterialState) {
    return {
        recurrence: state.recurrence,
        date: state.date,
        weekday: state.weekday,
        startTime: toHourMinute(state.startTime),
        endTime: state.endTime === null ? null : toHourMinute(state.endTime)
    };
}

/** Whether an event has no date left, as it was told and as it is now. */
function isOver(input: {
    readonly previous: VenueEventMaterialState;
    readonly current: VenueEventMaterialState;
    readonly now: Date;
}): boolean {
    const hasNext = (state: VenueEventMaterialState): boolean =>
        computeNextOccurrence({ ...state, from: input.now }) !== null;
    return !hasNext(input.previous) && !hasNext(input.current);
}

/**
 * When the «Avisame para la próxima fecha» link of a suspension notice stops working: the start
 * of the date AFTER the suspended one (HOS-2267 OQ-6). `null` when the notice offers no link:
 * only a weekly event has a next date to be notified about.
 */
function rearmLinkExpiry(state: VenueEventMaterialState): Date | null {
    if (state.recurrence !== 'weekly' || state.suspendedForDate === null) return null;
    const suspendedStart = occurrenceStartInstant({
        date: state.suspendedForDate,
        startTime: state.startTime
    });
    return computeNextOccurrence({ ...state, from: suspendedStart })?.startsAt ?? null;
}

async function processEvent(input: {
    readonly tx: VenueEventChangeTransaction;
    readonly now: Date;
    readonly ports: VenueEventChangeNoticePorts;
}): Promise<EventOutcome> {
    const { tx, now, ports } = input;
    const { event } = tx;
    const today = getLocalDateString({ instant: now });
    const current = materialState({ event, today });
    const previous = parseMaterialSnapshot(event.notifiedSnapshot);
    if (!event.isActive) {
        // Parked: the change is absorbed, never announced, and no cooldown starts.
        await tx.settle({ snapshot: current, lastChangeNoticeAt: null });
        return { parked: 1 };
    }
    if (previous === null) {
        await tx.settle({ snapshot: current, lastChangeNoticeAt: null });
        return { noSnapshot: 1 };
    }
    const kind = deriveChangeKind({ previous, current, today });
    if (kind === null) {
        await tx.clearTouched();
        return { unchanged: 1 };
    }
    if (
        kind === 'rescheduled' &&
        event.lastChangeNoticeAt !== null &&
        now.getTime() - event.lastChangeNoticeAt.getTime() < VENUE_EVENT_CHANGE_COOLDOWN_MS
    ) {
        return { coolingDown: 1 };
    }
    if (isOver({ previous, current, now })) {
        await tx.settle({ snapshot: current, lastChangeNoticeAt: null });
        return { finished: 1 };
    }

    // The plan gate, right before enqueueing. Anything but `true` is "no".
    const gate = await ports.readGate({ venues: [event.venue] });
    if (gate.get(event.venue.id) !== true) {
        await tx.settle({ snapshot: current, lastChangeNoticeAt: null });
        return { noGate: 1 };
    }

    const template = NotificationType.VENUE_EVENT_CHANGED;
    const occurrence = buildScheduleOccurrence({
        subjectKind: 'venue_event',
        subjectId: event.eventId,
        milestone: `change:${Math.floor(event.changeTouchedAt.getTime() / 1000)}`,
        targetDate: getLocalDateString({ instant: event.changeTouchedAt })
    });
    const outcome = {
        enqueued: 0,
        deduped: 0,
        skippedOptOut: 0,
        skippedNoRecipient: 0
    };
    const rearmExpiry = kind === 'suspended' ? rearmLinkExpiry(current) : null;
    let afterId: string | undefined;
    do {
        const page = await tx.listSubscribers({
            afterId,
            limit: VENUE_EVENT_CHANGE_AUDIENCE_PAGE
        });
        const recipients = await ports.readRecipients({
            userIds: page.subscribers.map((subscriber) => subscriber.userId)
        });
        for (const subscriber of page.subscribers) {
            const recipient = recipients.get(subscriber.userId);
            if (!recipient?.email || recipient.deleted) {
                outcome.skippedNoRecipient++;
                continue;
            }
            if (!(await ports.shouldSend({ userId: subscriber.userId }))) {
                outcome.skippedOptOut++;
                continue;
            }
            const payload = VenueEventChangedPayloadSchema.parse({
                locale: recipient.locale,
                venueName: event.venue.name,
                venueSlug: event.venue.slug,
                eventTitle: event.title,
                kind,
                before: scheduleOf(previous),
                after: scheduleOf(current),
                suspendedForDate: current.suspendedForDate,
                unsubscribeToken: createVenueNotificationToken({
                    id: subscriber.subscriptionId,
                    kind: 'venue_event'
                }),
                ...(rearmExpiry
                    ? {
                          rearmToken: createVenueEventRearmToken({
                              id: subscriber.subscriptionId,
                              expiresAt: rearmExpiry
                          })
                      }
                    : {})
            });
            const result = await tx.enqueue({
                userId: subscriber.userId,
                recipientEmail: recipient.email,
                payload,
                dedupKey: buildEmailDedupKey({
                    recipient: subscriber.userId,
                    template,
                    occurrence
                }),
                sendAfter: now
            });
            if (result.enqueued) outcome.enqueued++;
            else outcome.deduped++;
        }
        afterId = page.nextAfterId ?? undefined;
    } while (afterId !== undefined);

    const delivered = outcome.enqueued + outcome.deduped;
    await tx.settle({
        snapshot: current,
        // A notice that reached nobody starts no cooldown.
        lastChangeNoticeAt: delivered > 0 ? now : null
    });
    return { ...outcome, notified: delivered > 0 ? 1 : 0 };
}

/**
 * Runs one pass of the job.
 *
 * @param input.now - Reference instant (the run's start).
 * @param input.ports - I/O ports.
 * @returns The counters of the run.
 */
export async function runVenueEventChangeNotices({
    now,
    ports
}: RunVenueEventChangeNoticesInput): Promise<VenueEventChangeNoticesResult> {
    const totals = {
        considered: 0,
        notified: 0,
        enqueued: 0,
        deduped: 0,
        skippedLocked: 0,
        unchanged: 0,
        coolingDown: 0,
        finished: 0,
        noGate: 0,
        parked: 0,
        noSnapshot: 0,
        skippedOptOut: 0,
        skippedNoRecipient: 0,
        errors: 0
    };
    const cutoff = new Date(now.getTime() - VENUE_EVENT_CHANGE_DEBOUNCE_MS);
    const ids = await ports.listCandidateEventIds({
        cutoff,
        limit: VENUE_EVENT_CHANGE_SCAN_LIMIT
    });
    totals.considered = ids.length;
    for (const eventId of ids) {
        try {
            const outcome = await ports.withLockedEvent({ eventId, cutoff }, (tx) =>
                processEvent({ tx, now, ports })
            );
            if (outcome === null) {
                totals.skippedLocked++;
                continue;
            }
            for (const [key, value] of Object.entries(outcome)) {
                totals[key as keyof EventOutcome] += value;
            }
        } catch (error) {
            totals.errors++;
            apiLogger.error(
                { err: error instanceof Error ? error.message : String(error), eventId },
                'Venue event change notice failed for one event'
            );
        }
    }
    return totals;
}
