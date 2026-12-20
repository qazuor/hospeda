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
