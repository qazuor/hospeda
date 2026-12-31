/**
 * Thin wrapper around the OpenStreetMap Nominatim public endpoints.
 *
 * Usage policy: max 1 req/sec, bulk geocoding is forbidden, a meaningful
 * `User-Agent` should identify the app. Admin stays under it: one editor at a
 * time, searches behind a button, and the automatic reverse lookup after a
 * pin move is debounced (`use-pin-address-suggestion.ts`). If traffic ever
 * spikes, swap this for a hosted Nominatim alternative (LocationIQ, MapTiler)
 * without touching the field UI.
 *
 * See https://operations.osmfoundation.org/policies/nominatim/
 */

export interface NominatimForwardResult {
    readonly lat: number;
    readonly lng: number;
    readonly displayName: string;
    /**
     * House number Nominatim actually matched, if any.
     * `undefined` means OSM has no number on that road near the search and
     * the returned point is a best-effort fallback on the street centreline.
     */
    readonly matchedHouseNumber?: string;
    /** Street name Nominatim matched (best-effort). */
    readonly matchedStreet?: string;
}

export interface NominatimReverseResult {
    /** Street name (`road` / `pedestrian` from the address details). */
    readonly street?: string;
    /** House number (`house_number`). */
    readonly number?: string;
    /** Best-effort city name (`city` / `town` / `village`). */
    readonly city?: string;
    /** Human-readable full address as Nominatim returned it. */
    readonly displayName: string;
}

/**
 * Inputs for the forward geocoder. Prefer the structured fields
 * (`street`, `number`, `city`, `state`, `country`) over the free-form `query`
 * — structured search disambiguates much better. For example
 * `q=San Lorenzo 14, Concepción del Uruguay` happily matches a street called
 * "Concepción del Uruguay" in Cipolletti, while
 * `street=San Lorenzo 14&city=Concepción del Uruguay&country=Argentina`
 * pins the city correctly.
 */
export interface GeocodeForwardParams {
    readonly street?: string;
    readonly number?: string;
    readonly city?: string;
    readonly state?: string;
    readonly country?: string;
    /** Free-text fallback when none of the structured fields are available. */
    readonly query?: string;
    /**
     * Town the result must be in. Nominatim's `city=` also matches the
     * department of the same name, so it can answer with another town
     * (HOS-4515). Results in another town are discarded.
     */
    readonly locality?: string;
    /** Centre the search is bounded to (roughly 10 km around it). */
    readonly near?: { readonly lat: number; readonly lng: number };
    /** Two-letter country codes (lowercase) to scope the search. */
    readonly countryCodes?: readonly string[];
    readonly signal?: AbortSignal;
}

const SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
const REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';
const COMMON_HEADERS: HeadersInit = {
    'Accept-Language': 'es,en;q=0.7'
};

interface RawNominatimAddress {
    road?: string;
    pedestrian?: string;
    house_number?: string;
    city?: string;
    town?: string;
    village?: string;
    suburb?: string;
    neighbourhood?: string;
    municipality?: string;
}

interface RawNominatimPlace {
    lat?: string;
    lon?: string;
    display_name?: string;
    address?: RawNominatimAddress;
}

/** Half side, in degrees, of the box drawn around {@link GeocodeForwardParams.near}. */
const NEAR_BOX_DEGREES = 0.1;

const normalizePlaceName = (name: string): string =>
    name
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .trim()
        .toLowerCase();

/** Words OSM puts before a town's short name, as in "Puerto Ibicuy". */
const LOCALITY_PREFIXES = ['puerto', 'pueblo', 'villa', 'colonia'] as const;

/**
 * Whether a result lies in `locality`: its town is the name itself, the name
 * behind one of {@link LOCALITY_PREFIXES}, or the town's outskirts, which OSM
 * names "Límite de Ejido de Municipio de <town>". Any other name that merely
 * contains it is another town.
 *
 * A result naming no town at all passes only in a bounded search, where the
 * box is then the filter.
 */
function isInLocality({
    address,
    locality,
    isBounded
}: {
    readonly address: RawNominatimAddress | undefined;
    readonly locality: string;
    readonly isBounded: boolean;
}): boolean {
    const wanted = normalizePlaceName(locality);
    const accepted = new Set([wanted, ...LOCALITY_PREFIXES.map((prefix) => `${prefix} ${wanted}`)]);
    const names = [address?.city, address?.town, address?.village, address?.municipality]
        .filter((name): name is string => Boolean(name))
        .map(normalizePlaceName);
    if (names.length === 0) return isBounded;
    return names.some((name) => accepted.has(name) || name.endsWith(`municipio de ${wanted}`));
}

/**
 * Forward geocode → `{ lat, lng, displayName }` (first match). With a
 * `locality`, the first match in that town, preferring the requested number.
 *
 * @returns `null` when Nominatim returns no results (or none in `locality`).
 * @throws when the HTTP call fails or the body is not the expected shape.
 */
export async function geocodeForward(
    params: GeocodeForwardParams
): Promise<NominatimForwardResult | null> {
    const url = new URL(SEARCH_URL);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', params.locality ? '10' : '1');
    url.searchParams.set('addressdetails', '1');
    if (params.near) {
        const { lat, lng } = params.near;
        const box = [
            lng - NEAR_BOX_DEGREES,
            lat + NEAR_BOX_DEGREES,
            lng + NEAR_BOX_DEGREES,
            lat - NEAR_BOX_DEGREES
        ];
        url.searchParams.set('viewbox', box.map((edge) => edge.toFixed(4)).join(','));
        url.searchParams.set('bounded', '1');
    }
    if (params.countryCodes?.length) {
        url.searchParams.set('countrycodes', params.countryCodes.join(','));
    }

    const hasStructured = Boolean(params.street || params.city || params.state || params.country);
    if (hasStructured) {
        if (params.street) {
            // Nominatim convention: "<housenumber> <streetname>", which also
            // tolerates "<streetname> <number>". Combine when both available.
            const streetParam = params.number
                ? `${params.street} ${params.number}`.trim()
                : params.street;
            url.searchParams.set('street', streetParam);
        }
        if (params.city) url.searchParams.set('city', params.city);
        if (params.state) url.searchParams.set('state', params.state);
        if (params.country) url.searchParams.set('country', params.country);
    } else if (params.query) {
        url.searchParams.set('q', params.query);
    } else {
        return null;
    }

    const res = await fetch(url.toString(), {
        signal: params.signal,
        headers: COMMON_HEADERS
    });
    if (!res.ok) throw new Error(`Nominatim search HTTP ${res.status}`);

    const data: unknown = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;

    const places = data as RawNominatimPlace[];
    const { locality, number } = params;
    const candidates = locality
        ? places.filter((place) =>
              isInLocality({ address: place.address, locality, isBounded: Boolean(params.near) })
          )
        : places;
    const first =
        (locality && number
            ? candidates.find((place) => place.address?.house_number === number.trim())
            : undefined) ?? candidates[0];
    if (!first) return null;

    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    return {
        lat,
        lng,
        displayName: first.display_name ?? '',
        matchedHouseNumber: first.address?.house_number,
        matchedStreet: first.address?.road ?? first.address?.pedestrian
    };
}

/**
 * Reverse geocode: `{ lat, lng }` → structured address details.
 *
 * @returns `null` when no result.
 * @throws when the HTTP call fails or the body is not the expected shape.
 */
export async function geocodeReverse(
    lat: number,
    lng: number,
    options?: { signal?: AbortSignal }
): Promise<NominatimReverseResult | null> {
    const url = new URL(REVERSE_URL);
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('format', 'json');
    url.searchParams.set('addressdetails', '1');

    const res = await fetch(url.toString(), {
        signal: options?.signal,
        headers: COMMON_HEADERS
    });
    if (!res.ok) throw new Error(`Nominatim reverse HTTP ${res.status}`);

    const data: unknown = await res.json();
    if (typeof data !== 'object' || data === null) return null;
    const payload = data as { address?: RawNominatimAddress; display_name?: string };
    const address = payload.address;
    if (!address) return null;

    return {
        street: address.road ?? address.pedestrian ?? undefined,
        number: address.house_number ?? undefined,
        city: address.city ?? address.town ?? address.village ?? undefined,
        displayName: payload.display_name ?? ''
    };
}
