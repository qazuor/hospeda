/**
 * Public "featured" resolution for the events of a venue (HOS-2279).
 *
 * A venue agenda entry has no featuring state of its own and never will: an
 * event inherits the featured state of the venue it belongs to, whichever way
 * the venue got it (a plan that grants `featured_listing`, or a visibility
 * add-on; decision #46). The computed value is never stored, so there is no
 * second flag that could drift from the venue's.
 *
 * This is the single place that rule lives. It delegates to
 * {@link resolvePublicIsFeatured} so the event mark and the venue's own
 * `isFeatured` can never disagree.
 *
 * @module utils/venue-event-featured
 */

import { isVenueEventPast, type VenueEventTiming } from '@repo/schemas';
import {
    computeNextOccurrence,
    getLocalDateString,
    getUtcInstantForLocalMidnight,
    MARKET_TIMEZONE,
    occurrenceStartInstant
} from '@repo/utils';
import { resolvePublicIsFeatured } from './accommodation-featured';

/**
 * Resolves the PUBLIC `isFeatured` of every event of one venue.
 *
 * @param input - The venue's `featuredByEntitlement` column (`true`, `false`, `null` or absent).
 * @returns `true` only when the venue is featured; `false` for `false`, `null` and `undefined`.
 */
export const resolvePublicEventIsFeatured = (input: {
    readonly featuredByEntitlement?: boolean | null;
}): boolean => resolvePublicIsFeatured(input);

/**
 * Stamps the computed `isFeatured` on each public event of a venue.
 *
 * @param input.events - The venue's already filtered public events.
 * @param input.featuredByEntitlement - The venue's `featuredByEntitlement` column.
 * @returns The same events, each carrying the venue's featured state.
 */
export const withPublicEventIsFeatured = <T extends object>(input: {
    readonly events: readonly T[];
    readonly featuredByEntitlement?: boolean | null;
}): (T & { isFeatured: boolean })[] => {
    const isFeatured = resolvePublicEventIsFeatured({
        featuredByEntitlement: input.featuredByEntitlement
    });
    return input.events.map((event) => ({ ...event, isFeatured }));
};

const MS_PER_DAY = 86_400_000;

/** The timing fields an agenda entry is ordered by. */
type OrderableEvent = VenueEventTiming & {
    readonly weekday?: number | null;
    readonly startTime: string;
};

/**
 * When the event happens next, as a sort key (market zone, calendar day first):
 * an occurrence dated today counts for the whole day, even once it has started.
 * An occurrence of the day before that crosses midnight and has not ended yet
 * (weekly or one-off) sorts by its own start, ahead of today. Without a usable date it sorts last.
 */
const nextOccurrenceKey = ({
    event,
    now
}: {
    readonly event: OrderableEvent;
    readonly now: Date;
}): number => {
    const today = getLocalDateString({ instant: now, timeZone: MARKET_TIMEZONE });
    const startOfToday = getUtcInstantForLocalMidnight({
        date: today,
        timeZone: MARKET_TIMEZONE
    });
    if (
        event.endTime &&
        event.endTime < event.startTime &&
        now < occurrenceStartInstant({ date: today, startTime: event.endTime })
    ) {
        // Yesterday's occurrence: the first one after the day before started.
        const running = computeNextOccurrence({
            recurrence: event.recurrence,
            date: event.date ?? null,
            weekday: event.weekday ?? null,
            startTime: event.startTime,
            from: new Date(startOfToday.getTime() - MS_PER_DAY - 1)
        });
        if (running && running.startsAt < startOfToday) return running.startsAt.getTime();
    }
    const next = computeNextOccurrence({
        recurrence: event.recurrence,
        date: event.date ?? null,
        weekday: event.weekday ?? null,
        startTime: event.startTime,
        from: new Date(startOfToday.getTime() - 1)
    });
    if (next) return next.startsAt.getTime();
    if (event.recurrence === 'once' && event.date) {
        return occurrenceStartInstant({
            date: event.date,
            startTime: event.startTime
        }).getTime();
    }
    return Number.MAX_SAFE_INTEGER;
};

/**
 * Stamps the PUBLIC `isFeatured` of every event of one venue and orders the
 * agenda featured-first (HOS-2288).
 *
 * Rule per event: `venueFeatured OR (boostedByAddon AND NOT a one-off already
 * past)`. The "7 days or the event date, whichever first" cut lives here, in
 * the read: the add-on's own `ends_at` is enforced by the boost query, and a
 * one-off whose date passed stops being featured through
 * {@link isVenueEventPast} (the single definition of "past", venue zone). A
 * weekly event keeps the boost for the whole add-on period.
 *
 * Order: featured events first, then by next occurrence; a tie keeps the order
 * the events arrived in (the owner's `displayOrder`).
 *
 * Named apart from {@link resolvePublicEventIsFeatured}, which stays the
 * venue-level rule of HOS-2279.
 *
 * @param input.events - The venue's already live public events.
 * @param input.venueFeatured - The venue's own PUBLIC featured state.
 * @param input.boostedEventIds - Event ids with a live featured-event add-on.
 * @param input.now - The clock of the read (same instant as the liveness filter).
 * @returns The events with `isFeatured`, featured ones first.
 */
export const resolvePublicEventsIsFeatured = <
    T extends OrderableEvent & { readonly id: string }
>(input: {
    readonly events: readonly T[];
    readonly venueFeatured: boolean;
    readonly boostedEventIds: ReadonlySet<string>;
    readonly now: Date;
}): (T & { isFeatured: boolean })[] => {
    const stamped = input.events.map((event) => ({
        ...event,
        isFeatured:
            input.venueFeatured ||
            (input.boostedEventIds.has(event.id) && !isVenueEventPast({ event, now: input.now }))
    }));
    const byNextOccurrence = stamped
        .map((event) => ({ event, key: nextOccurrenceKey({ event, now: input.now }) }))
        .sort((a, b) => a.key - b.key)
        .map(({ event }) => event);
    return [
        ...byNextOccurrence.filter((e) => e.isFeatured),
        ...byNextOccurrence.filter((e) => !e.isFeatured)
    ];
};
