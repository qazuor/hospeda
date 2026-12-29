/**
 * @file event-location-name.ts
 * @description Display name of an event location from its public payload.
 */

/**
 * The public event-location payload names the place `placeName` (never `name`).
 *
 * @param params.location - The public event location, of unknown shape.
 * @param params.fallback - Used only when the payload carries no place name.
 * @returns The name to show in the title, breadcrumbs and metadata.
 */
export function resolveEventLocationName({
    location,
    fallback
}: {
    readonly location: Readonly<Record<string, unknown>>;
    readonly fallback: string;
}): string {
    const { placeName } = location;
    return typeof placeName === 'string' && placeName.trim() !== '' ? placeName : fallback;
}
