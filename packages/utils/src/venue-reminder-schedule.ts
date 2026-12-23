/**
 * When a venue event reminder leaves (HOS-2267, spec 6.1).
 * @module utils/venue-reminder-schedule
 *
 * Constants and pure rules only; no env vars, no clock. All wall-clock times are
 * in the market zone (`America/Argentina/Buenos_Aires`).
 */
import { getUtcInstantForLocalMidnight, MARKET_TIMEZONE } from './local-day';
import {
    computeNextOccurrence,
    occurrenceStartInstant,
    parseTimeToMinutes,
    type VenueEventOccurrenceRecurrence
} from './venue-event-occurrence';

/** Events starting before this wall-clock hour are reminded the day before. */
export const VENUE_REMINDER_EARLY_START_THRESHOLD_HOUR = 15;
/** Wall-clock hour a day-before reminder leaves. */
export const VENUE_REMINDER_PREVIOUS_DAY_SEND_HOUR = 18;
/** Wall-clock hour a same-day reminder leaves. */
export const VENUE_REMINDER_SAME_DAY_SEND_HOUR = 12;
/** A reminder never leaves with less than this lead time before the start. */
export const VENUE_REMINDER_MIN_LEAD_MS = 2 * 60 * 60 * 1000;
/** Zone of the schedule. */
export const VENUE_REMINDER_TIMEZONE = MARKET_TIMEZONE;

const MS_PER_HOUR = 60 * 60 * 1000;

/** Input for {@link computeReminderSendAt}. */
export interface ComputeReminderSendAtInput {
    /** Market-zone day the occurrence starts on, `YYYY-MM-DD`. */
    readonly occurrenceDate: string;
    /** Start time `HH:MM` or `HH:MM:SS`. */
    readonly startTime: string;
}

/**
 * The single instant the reminder of one occurrence leaves.
 *
 * Start before 15:00: the previous day at 18:00. Start at or after 15:00: the
 * same day at 12:00.
 *
 * @param input - {@link ComputeReminderSendAtInput}.
 * @returns The UTC instant.
 */
export function computeReminderSendAt({
    occurrenceDate,
    startTime
}: ComputeReminderSendAtInput): Date {
    const early = parseTimeToMinutes(startTime) < VENUE_REMINDER_EARLY_START_THRESHOLD_HOUR * 60;
    const dayStart = getUtcInstantForLocalMidnight({
        date: occurrenceDate,
        timeZone: VENUE_REMINDER_TIMEZONE
    });
    if (early) {
        // Previous calendar day 18:00 = this midnight minus (24 - 18) hours.
        return new Date(
            dayStart.getTime() - (24 - VENUE_REMINDER_PREVIOUS_DAY_SEND_HOUR) * MS_PER_HOUR
        );
    }
    return new Date(dayStart.getTime() + VENUE_REMINDER_SAME_DAY_SEND_HOUR * MS_PER_HOUR);
}

/** What the job does with one subscription right now. */
export type ReminderClassification = 'wait' | 'send' | 'discard';

/** Input for {@link classifyReminder}. */
export interface ClassifyReminderInput {
    /** From {@link computeReminderSendAt}. */
    readonly sendAt: Date;
    /** The UTC instant the occurrence starts. */
    readonly startsAt: Date;
    /** Evaluation instant. */
    readonly now: Date;
    /** When the subscription was created. */
    readonly subscribedAt: Date;
}

/**
 * Decides one reminder.
 *
 * - `discard`: less than 2 h to the start (or already started), or the
 *   subscription was created after `sendAt` (the tourist just asked and is looking).
 * - `wait`: `sendAt` is still ahead.
 * - `send`: `sendAt <= now <= startsAt - 2h`.
 *
 * @param input - {@link ClassifyReminderInput}.
 * @returns `'wait' | 'send' | 'discard'`.
 */
export function classifyReminder({
    sendAt,
    startsAt,
    now,
    subscribedAt
}: ClassifyReminderInput): ReminderClassification {
    if (now.getTime() > startsAt.getTime() - VENUE_REMINDER_MIN_LEAD_MS) return 'discard';
    if (subscribedAt.getTime() > sendAt.getTime()) return 'discard';
    if (now.getTime() < sendAt.getTime()) return 'wait';
    return 'send';
}

/**
 * Convenience: the send instant and start instant of one occurrence.
 *
 * @param input - {@link ComputeReminderSendAtInput}.
 * @returns `{ sendAt, startsAt }`.
 */
export function computeReminderTimes(input: ComputeReminderSendAtInput): {
    readonly sendAt: Date;
    readonly startsAt: Date;
} {
    return {
        sendAt: computeReminderSendAt(input),
        startsAt: occurrenceStartInstant({
            date: input.occurrenceDate,
            startTime: input.startTime
        })
    };
}

/** Input for {@link classifyOccurrenceReminder}. */
export interface ClassifyOccurrenceReminderInput {
    /** Market-zone day the occurrence starts on, `YYYY-MM-DD`. */
    readonly date: string;
    /** Start time `HH:MM` or `HH:MM:SS`. */
    readonly startTime: string;
    /** Evaluation instant. */
    readonly now: Date;
    /** When the subscription was created (`now` for one that does not exist yet). */
    readonly subscribedAt: Date;
}

/**
 * The ONE decision `wait | send | discard` for one occurrence (HOS-3207): it
 * derives the send and start instants and applies {@link classifyReminder}.
 * Both the reminder job and {@link canReminderStillBeSent} call it, so the
 * job and the "Avisame" offer cannot disagree.
 *
 * @param input - {@link ClassifyOccurrenceReminderInput}.
 * @returns What the job does with that subscription right now.
 */
export function classifyOccurrenceReminder({
    date,
    startTime,
    now,
    subscribedAt
}: ClassifyOccurrenceReminderInput): ReminderClassification {
    const { sendAt, startsAt } = computeReminderTimes({ occurrenceDate: date, startTime });
    return classifyReminder({ sendAt, startsAt, now, subscribedAt });
}

/** Why a reminder can no longer be sent (HOS-3207). */
export type ReminderUnsendableReason = 'TOO_LATE' | 'NOTIFICATIONS_NOT_AVAILABLE';

/** Input for {@link canReminderStillBeSent}. */
export interface CanReminderStillBeSentInput {
    readonly recurrence: VenueEventOccurrenceRecurrence;
    /** Calendar date `YYYY-MM-DD` of a one-off event. */
    readonly date: string | null;
    /** Weekday of a weekly event, Sunday = 0. */
    readonly weekday: number | null;
    /** Start time `HH:MM` or `HH:MM:SS`. */
    readonly startTime: string;
    /** Evaluation instant. */
    readonly now: Date;
    /**
     * When the subscription was created. Omit it for a subscription that does not
     * exist yet: it will be created `now`.
     */
    readonly subscribedAt?: Date;
    /** Whether the venue holds the notices entitlement right now. */
    readonly notificationsEntitled: boolean;
    /**
     * The date an existing subscription already targets (`remind_for_date`), `YYYY-MM-DD`,
     * today or later. Omit it (or pass `null`) to judge from the next occurrence.
     */
    readonly occurrenceDate?: string | null;
    /**
     * The one suspended occurrence of the event, `YYYY-MM-DD`: no reminder leaves for
     * it, so it is skipped like a too-late one.
     */
    readonly suspendedForDate?: string | null;
}

/** Outcome of {@link canReminderStillBeSent}. */
export type CanReminderStillBeSentResult =
    | { readonly sendable: true; readonly occurrenceDate: string }
    | { readonly sendable: false; readonly reason: ReminderUnsendableReason };

/**
 * The ONE answer to "can this reminder still be sent?" (HOS-3207), shared by the
 * "Avisame" API, the listing island and the reminder job's own rule.
 *
 * It is {@link classifyOccurrenceReminder} (the job's own decision) applied to the
 * targeted occurrence of the event (`occurrenceDate`, else the next one), so it cannot
 * drift from the cron: `discard` (less than 2 h to the start, or the subscription is
 * newer than the send instant) is unsendable for a one-off event, while a WEEKLY event
 * rolls to the following occurrence. `wait` and `send` are sendable. A suspended
 * occurrence (`suspendedForDate`) is never sendable: a weekly event skips it, a one-off
 * is `TOO_LATE`. Without the
 * entitlement nothing is sendable. An event with no upcoming occurrence is `TOO_LATE`.
 *
 * @param input - {@link CanReminderStillBeSentInput}.
 * @returns The date the reminder is for when sendable, otherwise the reason.
 */
export function canReminderStillBeSent({
    recurrence,
    date,
    weekday,
    startTime,
    now,
    subscribedAt,
    notificationsEntitled,
    occurrenceDate,
    suspendedForDate
}: CanReminderStillBeSentInput): CanReminderStillBeSentResult {
    if (!notificationsEntitled) return { sendable: false, reason: 'NOTIFICATIONS_NOT_AVAILABLE' };
    const event = { recurrence, date, weekday, startTime };
    const target = occurrenceDate ?? computeNextOccurrence({ ...event, from: now })?.date ?? null;
    if (target === null) return { sendable: false, reason: 'TOO_LATE' };
    const isUnsendable = (day: string): boolean =>
        day === suspendedForDate ||
        classifyOccurrenceReminder({
            date: day,
            startTime,
            now,
            subscribedAt: subscribedAt ?? now
        }) === 'discard';
    if (!isUnsendable(target)) return { sendable: true, occurrenceDate: target };
    if (recurrence !== 'weekly') return { sendable: false, reason: 'TOO_LATE' };

    // Weekly: the first occurrence strictly after the rejected one (and after now).
    const followingAfter = (day: string) => {
        const start = occurrenceStartInstant({ date: day, startTime });
        return computeNextOccurrence({
            ...event,
            from: start.getTime() > now.getTime() ? start : now
        });
    };
    let following = followingAfter(target);
    // Only one date can be suspended, so one more step is enough.
    if (following !== null && following.date === suspendedForDate) {
        following = followingAfter(following.date);
    }
    return following === null || isUnsendable(following.date)
        ? { sendable: false, reason: 'TOO_LATE' }
        : { sendable: true, occurrenceDate: following.date };
}
