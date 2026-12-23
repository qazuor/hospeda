/**
 * The algorithm of the `venue-event-reminders` job (HOS-2267, spec 6.2).
 *
 * Every hour it reads the "Avisame" subscriptions that are due, decides per row
 * whether to wait, send or discard, and queues the reminder in the common outbox.
 * All I/O goes through {@link VenueEventReminderPorts} so the decision logic is
 * testable without a database; {@link createDefaultVenueEventReminderPorts} wires
 * the real ones.
 *
 * Rules that are NOT free choices (owner decisions, HOS-2267 6.1 and context 4/5):
 * - the send instant and the 2 hour lead rule come from `@repo/utils`
 *   (`classifyOccurrenceReminder`, shared with the "Avisame" offer);
 * - a WEEKLY date that is too late is never consumed: `remind_for_date` rolls to the
 *   following occurrence (HOS-3207); a one-off is closed;
 * - a SUSPENDED date that runs out of time is closed, never rolled: only the tourist
 *   asks for the next one (HOS-2267 AC-15);
 * - a suspended date skips WITHOUT marking the row;
 * - the plan gate is read in batch right before enqueueing, and a venue the gate
 *   does not name `true` is skipped WITHOUT marking (a missing entry is `false`);
 * - an opted-out user is marked, not enqueued;
 * - a subscription whose date is already past and never reminded is consumed;
 * - a WEEKLY event's subscription is soft-deleted after its reminder is queued.
 *
 * @module utils/venue-notifications/venue-event-reminders
 */
import { buildEmailDedupKey, buildScheduleOccurrence } from '@repo/db';
import { NotificationType, VenueEventReminderPayloadSchema } from '@repo/notifications';
import {
    canReminderStillBeSent,
    classifyOccurrenceReminder,
    computeNextOccurrence,
    getLocalDateString,
    startOfMarketDay
} from '@repo/utils';
import { apiLogger } from '../logger';
import type { VenueNotificationGateVenue } from './gate';
import { createVenueNotificationToken } from './unsubscribe-token';

/** Defensive cap of reminders per user per market day (HOS-2267 OQ-4). */
export const VENUE_REMINDERS_PER_USER_PER_DAY = 5;

/** Most subscriptions one run reads; the next hourly run picks up the rest. */
export const VENUE_REMINDER_SCAN_LIMIT = 2000;

/** Locales a reminder can be written in. */
export type ReminderLocale = 'es' | 'en' | 'pt';

/** One due subscription joined with its event and venue. */
export interface ReminderCandidate {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly subscribedAt: Date;
    /** `YYYY-MM-DD`, or `null` for a row created before HOS-2267. */
    readonly remindForDate: string | null;
    readonly eventId: string;
    readonly eventTitle: string;
    readonly recurrence: 'once' | 'weekly';
    readonly eventDate: string | null;
    readonly weekday: number | null;
    readonly startTime: string;
    readonly endTime: string | null;
    readonly ticketUrl: string | null;
    readonly suspendedForDate: string | null;
    readonly venue: VenueNotificationGateVenue & {
        readonly name: string;
        readonly slug: string;
    };
}

/** The recipient facts read when a reminder is queued. */
export interface ReminderRecipient {
    readonly email: string | null;
    readonly locale: ReminderLocale;
    readonly deleted: boolean;
}

/** What closing a subscription does. */
export interface CloseSubscriptionInput {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly now: Date;
    /** Also soft-delete the row (consumed: weekly after sending, or a past date). */
    readonly softDelete: boolean;
}

/** Everything the reminder queue needs to write in ONE transaction. */
export interface EnqueueReminderInput extends CloseSubscriptionInput {
    readonly recipientEmail: string;
    readonly payload: Record<string, unknown>;
    readonly dedupKey: string;
}

/** The I/O the job needs. */
export interface VenueEventReminderPorts {
    /** Open subscriptions due today or tomorrow, plus null-date and past-date ones. */
    readonly listCandidates: (input: {
        readonly tomorrow: string;
        readonly limit: number;
    }) => Promise<readonly ReminderCandidate[]>;
    /** Stores the computed date of a row created before HOS-2267. */
    readonly backfillRemindForDate: (input: {
        readonly subscriptionId: string;
        readonly remindForDate: string;
    }) => Promise<void>;
    /** Moves a still-open weekly row to a later occurrence. */
    readonly rollRemindForDate: (input: {
        readonly subscriptionId: string;
        readonly remindForDate: string;
    }) => Promise<void>;
    /** Marks `reminded_at` (and soft-deletes when asked) without enqueueing. */
    readonly closeSubscription: (input: CloseSubscriptionInput) => Promise<void>;
    /** Plan gate, in batch. */
    readonly readGate: (input: {
        readonly venues: readonly VenueNotificationGateVenue[];
    }) => Promise<Map<string, boolean>>;
    /** Recipients by user id. A missing id means the account does not exist. */
    readonly readRecipients: (input: {
        readonly userIds: readonly string[];
    }) => Promise<ReadonlyMap<string, ReminderRecipient>>;
    /** `PreferenceService.shouldSendNotification(userId, VENUE_EVENT_REMINDER)`. */
    readonly shouldSendReminder: (input: { readonly userId: string }) => Promise<boolean>;
    /** Reminders already queued for the user since `since` (the per-day cap). */
    readonly countRemindersQueuedSince: (input: {
        readonly userId: string;
        readonly since: Date;
    }) => Promise<number>;
    /** Enqueues the mail and marks the subscription in one transaction. */
    readonly enqueueAndClose: (
        input: EnqueueReminderInput
    ) => Promise<{ readonly enqueued: boolean }>;
}

/** Counters of one run. */
export interface VenueEventRemindersResult {
    readonly considered: number;
    /** Rows that produced a queued mail. */
    readonly processed: number;
    /** Rows whose dedup key already existed (closed without a second mail). */
    readonly deduped: number;
    readonly skippedNoGate: number;
    readonly skippedOptOut: number;
    readonly skippedSuspended: number;
    readonly skippedWaiting: number;
    readonly skippedNoRecipient: number;
    readonly skippedCap: number;
    /** Closed without a mail: lead time too short, subscribed after the send instant. */
    readonly discarded: number;
    /** Weekly rows moved to the following occurrence because this one is too late. */
    readonly rolled: number;
    /** Past dates consumed (reminded_at + soft delete). */
    readonly consumedPast: number;
    readonly backfilled: number;
    readonly errors: number;
}

/** Input of {@link runVenueEventReminders}. */
export interface RunVenueEventRemindersInput {
    readonly now: Date;
    readonly ports: VenueEventReminderPorts;
}

const TIME_SLICE = /^(\d{2}:\d{2})/;

function toHourMinute(value: string): string {
    const match = TIME_SLICE.exec(value);
    return match?.[1] ?? value;
}

function toHttpUrlOrNull(value: string | null): string | null {
    if (!value) return null;
    return /^https?:\/\//i.test(value) ? value : null;
}

/**
 * Runs one pass of the reminder job.
 *
 * @param input.now - Reference instant (the run's start).
 * @param input.ports - I/O ports.
 * @returns The counters of the run.
 */
export async function runVenueEventReminders({
    now,
    ports
}: RunVenueEventRemindersInput): Promise<VenueEventRemindersResult> {
    const counters = {
        considered: 0,
        processed: 0,
        deduped: 0,
        skippedNoGate: 0,
        skippedOptOut: 0,
        skippedSuspended: 0,
        skippedWaiting: 0,
        skippedNoRecipient: 0,
        skippedCap: 0,
        discarded: 0,
        rolled: 0,
        consumedPast: 0,
        backfilled: 0,
        errors: 0
    };
    const today = getLocalDateString({ instant: now });
    const tomorrow = getLocalDateString({ instant: new Date(now.getTime() + 24 * 3_600_000) });
    const dayStart = startOfMarketDay({ instant: now });

    const rows = await ports.listCandidates({ tomorrow, limit: VENUE_REMINDER_SCAN_LIMIT });
    counters.considered = rows.length;

    // Steps 1 to 3: dates, past rows, classification, suspension.
    const ready: { candidate: ReminderCandidate; date: string }[] = [];
    for (const row of rows) {
        try {
            let date = row.remindForDate;
            if (date === null) {
                const next = computeNextOccurrence({
                    recurrence: row.recurrence,
                    date: row.eventDate,
                    weekday: row.weekday,
                    startTime: row.startTime,
                    from: now
                });
                if (next === null) {
                    await ports.closeSubscription({ ...closeArgs(row, now), softDelete: true });
                    counters.consumedPast++;
                    continue;
                }
                await ports.backfillRemindForDate({
                    subscriptionId: row.subscriptionId,
                    remindForDate: next.date
                });
                counters.backfilled++;
                date = next.date;
            }
            if (date < today) {
                await ports.closeSubscription({ ...closeArgs(row, now), softDelete: true });
                counters.consumedPast++;
                continue;
            }
            if (date > tomorrow) continue;
            const verdict = classifyOccurrenceReminder({
                date,
                startTime: row.startTime,
                now,
                subscribedAt: row.subscribedAt
            });
            if (verdict === 'wait') {
                counters.skippedWaiting++;
                continue;
            }
            if (verdict === 'discard') {
                // AC-15: a suspended date never moves to the next one by itself.
                if (row.suspendedForDate === date) {
                    await ports.closeSubscription({ ...closeArgs(row, now), softDelete: false });
                    counters.discarded++;
                    continue;
                }
                const rolled = canReminderStillBeSent({
                    recurrence: row.recurrence,
                    date: row.eventDate,
                    weekday: row.weekday,
                    startTime: row.startTime,
                    occurrenceDate: date,
                    suspendedForDate: row.suspendedForDate,
                    now,
                    subscribedAt: row.subscribedAt,
                    notificationsEntitled: true
                });
                if (rolled.sendable) {
                    await ports.rollRemindForDate({
                        subscriptionId: row.subscriptionId,
                        remindForDate: rolled.occurrenceDate
                    });
                    counters.rolled++;
                    continue;
                }
                await ports.closeSubscription({ ...closeArgs(row, now), softDelete: false });
                counters.discarded++;
                continue;
            }
            if (row.suspendedForDate === date) {
                counters.skippedSuspended++;
                continue;
            }
            ready.push({ candidate: row, date });
        } catch (error) {
            counters.errors++;
            logRowError(row, error);
        }
    }
    if (ready.length === 0) return counters;

    // Step 4: the plan gate, in batch, right before enqueueing.
    const distinctVenues = new Map<string, VenueNotificationGateVenue>();
    for (const { candidate } of ready) distinctVenues.set(candidate.venue.id, candidate.venue);
    const gate = await ports.readGate({ venues: [...distinctVenues.values()] });

    const recipients = await ports.readRecipients({
        userIds: [...new Set(ready.map(({ candidate }) => candidate.userId))]
    });
    const queuedPerUser = new Map<string, number>();

    // Steps 5 and 6.
    for (const { candidate, date } of ready) {
        try {
            if (gate.get(candidate.venue.id) !== true) {
                counters.skippedNoGate++;
                continue;
            }
            const recipient = recipients.get(candidate.userId);
            if (!recipient?.email || recipient.deleted) {
                counters.skippedNoRecipient++;
                continue;
            }
            if (!(await ports.shouldSendReminder({ userId: candidate.userId }))) {
                await ports.closeSubscription({ ...closeArgs(candidate, now), softDelete: false });
                counters.skippedOptOut++;
                continue;
            }
            const alreadyToday =
                queuedPerUser.get(candidate.userId) ??
                (await ports.countRemindersQueuedSince({
                    userId: candidate.userId,
                    since: dayStart
                }));
            if (alreadyToday >= VENUE_REMINDERS_PER_USER_PER_DAY) {
                counters.skippedCap++;
                apiLogger.warn(
                    { userId: candidate.userId, cap: VENUE_REMINDERS_PER_USER_PER_DAY },
                    'Venue event reminder cut by the per-user daily cap'
                );
                continue;
            }
            const template = NotificationType.VENUE_EVENT_REMINDER;
            const payload = VenueEventReminderPayloadSchema.parse({
                locale: recipient.locale,
                venueName: candidate.venue.name,
                venueSlug: candidate.venue.slug,
                eventTitle: candidate.eventTitle,
                occurrenceDate: date,
                startTime: toHourMinute(candidate.startTime),
                endTime: candidate.endTime ? toHourMinute(candidate.endTime) : null,
                ticketUrl: toHttpUrlOrNull(candidate.ticketUrl),
                unsubscribeToken: createVenueNotificationToken({
                    id: candidate.subscriptionId,
                    kind: 'venue_event'
                })
            });
            const dedupKey = buildEmailDedupKey({
                recipient: candidate.userId,
                template,
                occurrence: buildScheduleOccurrence({
                    subjectKind: 'venue_event',
                    subjectId: candidate.eventId,
                    milestone: 'reminder',
                    targetDate: date
                })
            });
            const result = await ports.enqueueAndClose({
                ...closeArgs(candidate, now),
                softDelete: candidate.recurrence === 'weekly',
                recipientEmail: recipient.email,
                payload,
                dedupKey
            });
            queuedPerUser.set(candidate.userId, alreadyToday + (result.enqueued ? 1 : 0));
            if (result.enqueued) counters.processed++;
            else counters.deduped++;
        } catch (error) {
            counters.errors++;
            logRowError(candidate, error);
        }
    }
    return counters;
}

function closeArgs(row: ReminderCandidate, now: Date): Omit<CloseSubscriptionInput, 'softDelete'> {
    return { subscriptionId: row.subscriptionId, userId: row.userId, now };
}

function logRowError(row: ReminderCandidate, error: unknown): void {
    apiLogger.error(
        {
            err: error instanceof Error ? error.message : String(error),
            subscriptionId: row.subscriptionId
        },
        'Venue event reminder failed for one subscription'
    );
}
