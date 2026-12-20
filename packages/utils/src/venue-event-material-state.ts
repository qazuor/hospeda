/**
 * Material state of a venue event and the change kinds derived from it
 * (HOS-2269, spec 6.1).
 * @module utils/venue-event-material-state
 *
 * Pure and clock-free: callers inject `today` (a market-zone `YYYY-MM-DD`).
 * What counts as a change worth telling a tourist about is exactly the six
 * fields of {@link VenueEventMaterialState}. A title, a description, the order,
 * `is_active` or the ticket link are NOT material and never appear here.
 */

/** How the event repeats. */
export type VenueEventMaterialRecurrence = 'once' | 'weekly';

/** The kind of change a notice announces, ordered by gravity: suspended > rescheduled > resumed. */
export type VenueEventChangeKindValue = 'suspended' | 'rescheduled' | 'resumed';

/** The material state of an event, as stored in `venue_events.notified_snapshot`. */
export interface VenueEventMaterialState {
    readonly recurrence: VenueEventMaterialRecurrence;
    /** `YYYY-MM-DD` of a `once` event, else `null`. */
    readonly date: string | null;
    /** Weekday (0 = Sunday) of a `weekly` event, else `null`. */
    readonly weekday: number | null;
    /** `HH:MM`. */
    readonly startTime: string;
    /** `HH:MM`, or `null` when the venue does not state an end. */
    readonly endTime: string | null;
    /** The suspended day, `YYYY-MM-DD`, only while it is today or later. */
    readonly suspendedForDate: string | null;
}

/** The stored fields {@link materialState} reads (a Postgres row works as is). */
export interface VenueEventMaterialSource {
    readonly recurrence: VenueEventMaterialRecurrence;
    readonly date: string | null;
    readonly weekday: number | null;
    /** `HH:MM` or the `HH:MM:SS` a Postgres `time` column returns. */
    readonly startTime: string;
    readonly endTime: string | null;
    readonly suspendedForDate: string | null;
}

/** Input of {@link materialState}. */
export interface MaterialStateInput {
    readonly event: VenueEventMaterialSource;
    /** Today in the market zone, `YYYY-MM-DD`. */
    readonly today: string;
}

/** Input of {@link compareMaterialState} and {@link deriveChangeKind}. */
export interface CompareMaterialStateInput {
    readonly previous: VenueEventMaterialState;
    readonly current: VenueEventMaterialState;
    /** Today in the market zone, `YYYY-MM-DD`. */
    readonly today: string;
}

const HOUR_MINUTE = /^(\d{2}):(\d{2})/;
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

function toHourMinute(value: string): string {
    return HOUR_MINUTE.exec(value)?.[0] ?? value;
}

/**
 * A suspension only counts while it is today or later: a past one is inert, so
 * the weekly event that "comes back by itself" is never read as a resumption.
 */
function liveSuspension(input: {
    readonly date: string | null;
    readonly today: string;
}): string | null {
    return input.date !== null && input.date >= input.today ? input.date : null;
}

/**
 * Builds the material state of a stored event.
 *
 * Times are cut to `HH:MM`, the field that does not belong to the recurrence is
 * forced to `null`, and a past `suspendedForDate` becomes `null`.
 *
 * @param input - The stored event and today's market day.
 * @returns The normalised state.
 */
export function materialState({ event, today }: MaterialStateInput): VenueEventMaterialState {
    return {
        recurrence: event.recurrence,
        date: event.recurrence === 'once' ? event.date : null,
        weekday: event.recurrence === 'weekly' ? event.weekday : null,
        startTime: toHourMinute(event.startTime),
        endTime: event.endTime === null ? null : toHourMinute(event.endTime),
        suspendedForDate: liveSuspension({ date: event.suspendedForDate, today })
    };
}

/**
 * Reads a `notified_snapshot` value back into a state.
 *
 * @param value - The jsonb column value.
 * @returns The state, or `null` when the value is absent or not a snapshot.
 */
export function parseMaterialSnapshot(value: unknown): VenueEventMaterialState | null {
    if (typeof value !== 'object' || value === null) return null;
    const raw = value as Record<string, unknown>;
    const { recurrence, date, weekday, startTime, endTime, suspendedForDate } = raw;
    if (recurrence !== 'once' && recurrence !== 'weekly') return null;
    if (typeof startTime !== 'string') return null;
    const isDay = (v: unknown): v is string => typeof v === 'string' && CALENDAR_DAY.test(v);
    if (date !== null && !isDay(date)) return null;
    if (suspendedForDate !== null && !isDay(suspendedForDate)) return null;
    if (
        weekday !== null &&
        !(Number.isInteger(weekday) && (weekday as number) >= 0 && (weekday as number) <= 6)
    ) {
        return null;
    }
    if (endTime !== null && typeof endTime !== 'string') return null;
    return {
        recurrence,
        date: date as string | null,
        weekday: weekday as number | null,
        startTime: toHourMinute(startTime),
        endTime: endTime === null ? null : toHourMinute(endTime as string),
        suspendedForDate: suspendedForDate as string | null
    };
}

/** Whether the schedule (not the suspension) differs. */
function scheduleDiffers(a: VenueEventMaterialState, b: VenueEventMaterialState): boolean {
    return (
        a.recurrence !== b.recurrence ||
        a.date !== b.date ||
        a.weekday !== b.weekday ||
        a.startTime !== b.startTime ||
        a.endTime !== b.endTime
    );
}

/**
 * Whether two states differ in anything material. A suspension that is already
 * past is normalised to `null` on BOTH sides before comparing.
 *
 * @param input - Both states and today's market day.
 * @returns `true` when there is something to communicate.
 */
export function compareMaterialState({
    previous,
    current,
    today
}: CompareMaterialStateInput): boolean {
    const a = {
        ...previous,
        suspendedForDate: liveSuspension({ date: previous.suspendedForDate, today })
    };
    const b = {
        ...current,
        suspendedForDate: liveSuspension({ date: current.suspendedForDate, today })
    };
    return scheduleDiffers(a, b) || a.suspendedForDate !== b.suspendedForDate;
}

/**
 * The kind of notice a difference deserves, by gravity: `suspended` over
 * `rescheduled` over `resumed`.
 *
 * - `suspended`: the event is suspended for a date it was not suspended for.
 * - `rescheduled`: recurrence, date, weekday or any hour changed.
 * - `resumed`: the suspension is gone and nothing else changed.
 *
 * @param input - Both states and today's market day.
 * @returns The kind, or `null` when nothing material differs.
 */
export function deriveChangeKind(
    input: CompareMaterialStateInput
): VenueEventChangeKindValue | null {
    if (!compareMaterialState(input)) return null;
    const before = liveSuspension({ date: input.previous.suspendedForDate, today: input.today });
    const after = liveSuspension({ date: input.current.suspendedForDate, today: input.today });
    if (after !== null && after !== before) return 'suspended';
    if (scheduleDiffers(input.previous, input.current)) return 'rescheduled';
    return 'resumed';
}
