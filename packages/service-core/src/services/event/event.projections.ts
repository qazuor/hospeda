/**
 * Read-shape helpers of the event card surfaces (SPEC-095), moved out of
 * `event.service.ts` to keep that file under its size budget (HOS-3086).
 */
import type { Event, EventLocation } from '@repo/schemas';
import { projectEventLocationCityDestination } from '../eventLocation/eventLocation.projections';

/**
 * Relations for public card surfaces (listing + home). Like the default list
 * relations but `location` is loaded with its nested `destination` so cards
 * can show the originating city (SPEC-095). The raw nested `destination` is
 * projected into `location.cityDestination` via {@link projectEventLocationCity}
 * before the response schema keeps `cityDestination` and strips the raw
 * `destination`.
 *
 * Kept separate from the default list relations so detail (`getById`) and
 * admin surfaces, which never surface the city, don't pay for an unused
 * destinations JOIN.
 *
 * @returns A fresh relations object.
 */
export function eventCardListRelations() {
    return { author: true, organizer: true, location: { destination: true } };
}

/**
 * Projects an event's eager-loaded `location.destination` relation into the
 * public `location.cityDestination` shape (SPEC-095) so event cards can render
 * the originating city/destination. Mirrors EventLocationService's projection,
 * reached one level down through the event's `location` relation. Events
 * without a loaded location are returned unchanged.
 *
 * @param event - The event read with card relations.
 * @returns The event with `location.cityDestination` projected.
 */
export function projectEventLocationCity(event: Event): Event {
    const location = (event as { location?: EventLocation | null }).location;
    if (!location) return event;
    return {
        ...event,
        location: projectEventLocationCityDestination(location)
    } as Event;
}
