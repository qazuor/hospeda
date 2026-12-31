/**
 * Identifies a pin position to about 1 m, so a reverse-geocoding answer can be
 * matched to the point it was asked for.
 *
 * @param input.lat - Latitude.
 * @param input.lng - Longitude.
 * @returns The key.
 */
export function buildPointKey({
    lat,
    lng
}: {
    readonly lat: number;
    readonly lng: number;
}): string {
    return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}
