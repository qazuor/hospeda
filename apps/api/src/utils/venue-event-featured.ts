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
 * The sort is a stable partition: featured events first, every other event
 * keeps the order it arrived in (next occurrence).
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
    T extends VenueEventTiming & { readonly id: string }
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
    return [...stamped.filter((e) => e.isFeatured), ...stamped.filter((e) => !e.isFeatured)];
};
