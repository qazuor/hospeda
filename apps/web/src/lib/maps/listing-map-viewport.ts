import type { ListingBBox } from '@/components/maps/ListingMap.client';

/** Maximum number of pins/cards displayed at a time. */
export const LISTING_MAP_DISPLAY_CAP = 100;

/** Apply the viewport to the public catalog before capping the rendered results. */
export function selectViewportItems<
    T extends {
        readonly approximateLocation: { readonly lat: number; readonly lng: number };
    }
>({
    items,
    viewport,
    limit
}: {
    readonly items: readonly T[];
    readonly viewport: ListingBBox | null;
    readonly limit: number;
}): readonly T[] {
    if (!viewport) return items.slice(0, limit);
    return items
        .filter(({ approximateLocation: { lat, lng } }) => {
            if (lat < viewport.south || lat > viewport.north) return false;
            // Leaflet may report unwrapped bounds when the user pans across a world copy.
            const unwrappedLng = lng + 360 * Math.ceil((viewport.west - lng) / 360);
            return unwrappedLng <= viewport.east;
        })
        .slice(0, limit);
}
