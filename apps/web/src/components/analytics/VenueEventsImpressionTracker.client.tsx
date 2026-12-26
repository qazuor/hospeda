/**
 * @file VenueEventsImpressionTracker.client.tsx
 * @description Headless React island that records ONE impression beacon per
 * page load for the venue's agenda section (HOS-2265).
 *
 * A "view" of an event is an IMPRESSION of the agenda section of the venue
 * detail page, not a page of its own (owner decision OQ-1). When the
 * `#venue-venue-events` section enters the viewport it sends a single
 * `EVENT_IMPRESSION` beacon carrying the ids of the events the page rendered
 * (read from `data-venue-event-id` on each entry, never from a new fetch), up
 * to the 30-id batch ceiling. IntersectionObserver fires it exactly ONCE per
 * page load; the observer is disconnected after the first intersect.
 *
 * Renders nothing and reads nothing session-dependent: the ids are already in
 * the public, cached agenda HTML, so the page stays session-blind
 * (rule `cacheable-pages-are-session-blind` of `scripts/check-web-cache-contract.ts`). Without
 * `IntersectionObserver` support the island does nothing (no crash, no beacon).
 */

import { EntityInteractionKindEnum } from '@repo/schemas';
import { useEffect } from 'react';
import { sendInteractionBeacon } from '@/lib/analytics/interaction-capture';

/** The section id the agenda renders and this island observes. */
export const VENUE_EVENTS_SECTION_ID = 'venue-venue-events';
/** Attribute carrying the venue event id of one rendered agenda entry. */
export const VENUE_EVENT_ID_ATTRIBUTE = 'data-venue-event-id';
/** The batch ceiling of the capture body schema (HOS-2265). */
const EVENT_IMPRESSION_BATCH_MAX = 30;

/** Props for {@link VenueEventsImpressionTracker}. */
interface VenueEventsImpressionTrackerProps {
    /** Vertical of the page. Defaults to `VENUE`. */
    readonly entityType?: 'VENUE';
    /** UUID of the venue listing the page belongs to. */
    readonly entityId: string;
}

/**
 * Headless island that sends one `EVENT_IMPRESSION` beacon when the agenda
 * section enters the viewport.
 *
 * @param props - The listing id (RO-RO).
 * @returns `null`; no DOM output.
 */
export function VenueEventsImpressionTracker({
    entityType = 'VENUE',
    entityId
}: VenueEventsImpressionTrackerProps): null {
    useEffect(() => {
        if (typeof IntersectionObserver === 'undefined') return;
        const section = document.getElementById(VENUE_EVENTS_SECTION_ID);
        if (!section) return;
        const eventIds = Array.from(section.querySelectorAll(`[${VENUE_EVENT_ID_ATTRIBUTE}]`))
            .map((element) => element.getAttribute(VENUE_EVENT_ID_ATTRIBUTE))
            .filter((id): id is string => typeof id === 'string' && id.length > 0);
        if (eventIds.length === 0) return;

        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue;
                    observer.disconnect();
                    sendInteractionBeacon({
                        entityType,
                        entityId,
                        kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                        eventIds: eventIds.slice(0, EVENT_IMPRESSION_BATCH_MAX)
                    });
                    return;
                }
            },
            { threshold: 0 }
        );
        observer.observe(section);
        return () => observer.disconnect();
    }, [entityType, entityId]);

    return null;
}
