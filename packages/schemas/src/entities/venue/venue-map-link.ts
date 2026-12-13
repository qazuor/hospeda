/**
 * Whether a venue page can render its "Ver en el mapa" link (HOS-2187).
 *
 * The page needs BOTH a street line and a usable pin; the public page and the
 * interaction capture read this one predicate, so the API cannot count a map tap
 * on a venue whose page never shows the link.
 *
 * @module entities/venue/venue-map-link
 */

/** The address fields the rule reads, in the flat shape the public payload uses. */
export interface VenueMapLinkLocation {
    readonly street?: string | null | undefined;
    readonly lat?: string | number | null | undefined;
    readonly long?: string | number | null | undefined;
}

/**
 * The venue's pinned coordinates as numbers, or `null` when the owner pinned none
 * (empty values) or they do not parse. `0` is a real coordinate.
 *
 * @param input.location - Flat address fields, or nullish.
 * @returns `{ lat, lng }`, or `null`.
 */
export function resolveVenuePinCoordinates({
    location
}: {
    readonly location: VenueMapLinkLocation | null | undefined;
}): { readonly lat: number; readonly lng: number } | null {
    if (!location) return null;
    const { lat, long } = location;
    if (lat === undefined || lat === null || lat === '') return null;
    if (long === undefined || long === null || long === '') return null;
    const parsedLat = Number(lat);
    const parsedLng = Number(long);
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) return null;
    return { lat: parsedLat, lng: parsedLng };
}

/**
 * Whether the address has a street line (the block is not rendered without one).
 *
 * @param input.location - Flat address fields, or nullish.
 */
export function hasVenueStreet({
    location
}: {
    readonly location: VenueMapLinkLocation | null | undefined;
}): boolean {
    return typeof location?.street === 'string' && location.street !== '';
}

/**
 * Whether the page renders the map link: a street line plus usable coordinates.
 *
 * @param input.location - Flat address fields, or nullish.
 */
export function venueHasMapLink({
    location
}: {
    readonly location: VenueMapLinkLocation | null | undefined;
}): boolean {
    return hasVenueStreet({ location }) && resolveVenuePinCoordinates({ location }) !== null;
}
