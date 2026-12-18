import type { EventPublic } from '@repo/schemas';
import { accommodationsApi, destinationsApi } from '@/lib/api/endpoints';
import { toAccommodationCardProps } from '@/lib/api/transforms';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrlWithParams } from '@/lib/urls';

const CARD_LIMIT = 4;
// Straight-line distance used by the public accommodation search.
const SEARCH_RADIUS_KM = 50;

/** Prefer the host destination, then consume the geographic search in distance order. */
export function selectNearbyStays<T extends { readonly slug: string }>({
    local,
    nearby
}: {
    readonly local: readonly T[];
    readonly nearby: readonly T[];
}) {
    const unique = new Map<string, T>();
    for (const stay of [...local, ...nearby]) {
        if (stay.slug && !unique.has(stay.slug)) unique.set(stay.slug, stay);
        if (unique.size === CARD_LIMIT) break;
    }
    return { stays: [...unique.values()] };
}

function readCoordinates({
    coordinates
}: {
    readonly coordinates?: {
        readonly lat?: string | number;
        readonly long?: string | number;
    } | null;
}) {
    const latitude = Number(String(coordinates?.lat ?? '').trim() || 'NaN');
    const longitude = Number(String(coordinates?.long ?? '').trim() || 'NaN');
    if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return undefined;
    return { latitude, longitude };
}

/** Read public stays for the event, with a destination-filtered listing as fallback. */
export async function readNearbyStays({
    location,
    locale,
    includeDestinationName = false
}: {
    readonly location: EventPublic['location'];
    readonly locale: SupportedLocale;
    readonly includeDestinationName?: boolean;
}) {
    const destinationId = location?.destinationId;
    const fallbackHref = buildUrlWithParams({
        locale,
        path: 'alojamientos',
        params: destinationId ? { destinationIds: destinationId } : {}
    });
    const [local, linkedDestination] = await Promise.all([
        destinationId ? accommodationsApi.list({ destinationId, pageSize: CARD_LIMIT }) : undefined,
        destinationId && includeDestinationName
            ? destinationsApi.getById({ id: destinationId })
            : undefined
    ]);
    const localStays = selectNearbyStays({
        local: local?.ok ? local.data.items : [],
        nearby: []
    }).stays;
    let degraded = local !== undefined && (!local.ok || Boolean(local.degraded));
    if (linkedDestination) {
        degraded ||= linkedDestination.ok
            ? Boolean(linkedDestination.degraded)
            : linkedDestination.error.status !== 404;
    }
    let stays = localStays;

    if (localStays.length < CARD_LIMIT) {
        let center = readCoordinates({ coordinates: location?.coordinates });
        if (!center && destinationId) {
            const destination =
                linkedDestination ?? (await destinationsApi.getById({ id: destinationId }));
            if (destination.ok)
                center = readCoordinates({ coordinates: destination.data.location?.coordinates });
            degraded ||= destination.ok
                ? Boolean(destination.degraded)
                : destination.error.status !== 404;
        }
        if (center) {
            const nearby = await accommodationsApi.list({
                ...center,
                radius: SEARCH_RADIUS_KM,
                sortBy: 'distance',
                sortOrder: 'asc',
                // At most CARD_LIMIT - 1 of these can duplicate local cards.
                pageSize: CARD_LIMIT * 2 - 1
            });
            degraded ||= !nearby.ok || Boolean(nearby.degraded);
            stays = selectNearbyStays({
                local: localStays,
                nearby: nearby.ok ? nearby.data.items : []
            }).stays;
        }
    }

    return {
        cards: stays.map((item) => toAccommodationCardProps({ item, locale })),
        fallbackHref,
        ...(linkedDestination?.ok ? { destinationName: linkedDestination.data.name } : {}),
        degraded
    };
}
