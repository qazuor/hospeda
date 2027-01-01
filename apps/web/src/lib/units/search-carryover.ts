/**
 * @file search-carryover.ts
 * @description What a search says about the units of a complex or hotel (HOS-55), carried from the
 * result card to the listing page in the URL fragment: `#unidades?minGuests=8&maxPrice=80000`. The
 * browser never sends a fragment, so the cached page stays a single one.
 *
 * The names are the ones of the search request. Whatever comes back from the address is checked
 * field by field: a wrong one is ignored, the rest still counts.
 */

import { z } from 'zod';
import type { AccommodationListingApiQuery } from '../accommodation-listing-filters/parse-listing-filters';

/** Id of the units section, where the fragment lands. */
export const UNITS_ANCHOR = 'unidades';

/** The search toggles that stand for an amenity or any of its variants. */
export const QUICK_AMENITIES = ['hasWifi', 'hasPool', 'hasParking'] as const;

/** One of {@link QUICK_AMENITIES}. */
export type QuickAmenity = (typeof QUICK_AMENITIES)[number];

/** The filters with a number that each unit has to meet by itself. */
export const UNIT_LIMITS = [
    'minPrice',
    'maxPrice',
    'maxGuests',
    'minBedrooms',
    'maxBedrooms',
    'minBathrooms',
    'maxBathrooms'
] as const;

/** One of {@link UNIT_LIMITS}. */
export type UnitLimit = (typeof UNIT_LIMITS)[number];

/** The limits in force. Prices are in the units of the currency, not in cents. */
export type UnitLimits = Readonly<Partial<Record<UnitLimit, number>>>;

/** A stay: the night of `checkOut` is not part of it. Both are `YYYY-MM-DD`. */
export interface UnitStay {
    readonly checkIn: string;
    readonly checkOut: string;
}

/** What a search asks of the units. */
export interface UnitSearch {
    readonly guests: number | null;
    readonly limits: UnitLimits;
    /** Currency the search asked for, when it did. */
    readonly currency?: string;
    /** Ids of the catalog, and the {@link QUICK_AMENITIES} by name. */
    readonly amenityIds: readonly string[];
    readonly stay: UnitStay | null;
}

/** Bounded and free of overlapping repetitions, so a long address costs nothing. */
const wholeNumber = z
    .string()
    .regex(/^\d{1,4}$/)
    .transform(Number);
const people = wholeNumber.refine((value) => value > 0);
const amount = z
    .string()
    .regex(/^\d{1,12}(\.\d{1,6})?$/)
    .transform(Number);
const day = z.iso.date();
const amenityId = z.uuid().toLowerCase();

const LIMIT_SCHEMAS: Readonly<Record<UnitLimit, z.ZodType<number>>> = {
    minPrice: amount,
    maxPrice: amount,
    maxGuests: people,
    minBedrooms: wholeNumber,
    maxBedrooms: wholeNumber,
    minBathrooms: wholeNumber,
    maxBathrooms: wholeNumber
};

/** Most amenities read from an address. A search never gets near it. */
const MAX_AMENITIES = 50;

function isQuickAmenity(id: string): id is QuickAmenity {
    return QUICK_AMENITIES.some((name) => name === id);
}

/** Both days or neither, as the search does, and never a stay that already began. */
function readStay({
    params,
    today
}: {
    readonly params: URLSearchParams;
    readonly today: string;
}): UnitStay | null {
    const checkIn = day.safeParse(params.get('checkIn')).data;
    const checkOut = day.safeParse(params.get('checkOut')).data;
    if (!checkIn || !checkOut || checkOut <= checkIn || checkIn < today) return null;
    return { checkIn, checkOut };
}

/**
 * Writes a search as the fragment of a listing page, without the `#`.
 *
 * @param input.search - What is asked of the units.
 * @returns `unidades?minGuests=8`, or only `unidades` when nothing is asked.
 */
export function encodeUnitSearch({ search }: { readonly search: UnitSearch }): string {
    const { guests, limits, currency, amenityIds, stay } = search;
    const params = new URLSearchParams();
    if (guests) params.set('minGuests', String(guests));
    for (const limit of UNIT_LIMITS) {
        const value = limits[limit];
        if (value !== undefined) params.set(limit, String(value));
    }
    if (currency) params.set('currency', currency);
    const ids = amenityIds.filter((id) => !isQuickAmenity(id));
    if (ids.length > 0) params.set('amenities', ids.join(','));
    for (const name of QUICK_AMENITIES) if (amenityIds.includes(name)) params.set(name, 'true');
    if (stay) {
        params.set('checkIn', stay.checkIn);
        params.set('checkOut', stay.checkOut);
    }
    const query = params.toString();
    return query ? `${UNITS_ANCHOR}?${query}` : UNITS_ANCHOR;
}

/**
 * Whether the fragment of an address carries a search, readable or not.
 *
 * @param hash - `location.hash`.
 */
export function isUnitSearchHash(hash: string): boolean {
    return hash.startsWith(`#${UNITS_ANCHOR}?`);
}

/**
 * Reads the search of a listing page from its address.
 *
 * @param input.hash - `location.hash`.
 * @param input.today - The day it is, `YYYY-MM-DD`: a stay before it is ignored.
 * @returns The search, or `null` when the fragment carries nothing that can be used.
 */
export function parseUnitSearch({
    hash,
    today
}: {
    readonly hash: string;
    readonly today: string;
}): UnitSearch | null {
    if (!isUnitSearchHash(hash)) return null;
    const params = new URLSearchParams(hash.slice(hash.indexOf('?') + 1));

    const limits: Partial<Record<UnitLimit, number>> = {};
    for (const limit of UNIT_LIMITS) {
        const value = LIMIT_SCHEMAS[limit].safeParse(params.get(limit)).data;
        if (value !== undefined) limits[limit] = value;
    }
    const ids = (params.get('amenities') ?? '')
        .split(',', MAX_AMENITIES)
        .flatMap((id) => amenityId.safeParse(id).data ?? []);
    const currency = z
        .string()
        .regex(/^[A-Z]{3}$/)
        .safeParse(params.get('currency')).data;
    const search: UnitSearch = {
        guests: people.safeParse(params.get('minGuests')).data ?? null,
        limits,
        ...(currency ? { currency } : {}),
        amenityIds: [
            ...new Set<string>(ids),
            ...QUICK_AMENITIES.filter((name) => params.get(name) === 'true')
        ],
        stay: readStay({ params, today })
    };
    const isEmpty =
        search.guests === null &&
        Object.keys(limits).length === 0 &&
        search.amenityIds.length === 0 &&
        search.stay === null;
    return isEmpty ? null : search;
}

/**
 * Builds the fragment of a result card from the request its search sent, so the page judges the
 * units by what the server judged them. What is about the whole place is left out.
 *
 * @param input.query - The query of the listing request.
 * @returns The fragment without the `#`, or `undefined` when the search asks nothing of the units.
 */
export function buildUnitSearchFragment({
    query
}: {
    readonly query: AccommodationListingApiQuery;
}): string | undefined {
    const limits: Partial<Record<UnitLimit, number>> = {};
    for (const limit of UNIT_LIMITS) {
        const value = query[limit];
        if (value !== undefined && Number.isFinite(value)) limits[limit] = value;
    }
    const { checkIn, checkOut, minGuests, currency } = query;
    const fragment = encodeUnitSearch({
        search: {
            guests: minGuests !== undefined && Number.isFinite(minGuests) ? minGuests : null,
            limits,
            ...(currency ? { currency } : {}),
            amenityIds: [
                ...(query.amenities ?? '')
                    .split(',')
                    .map((id) => id.trim())
                    .filter(Boolean),
                ...QUICK_AMENITIES.filter((name) => query[name])
            ],
            stay: checkIn && checkOut ? { checkIn, checkOut } : null
        }
    });
    return fragment === UNITS_ANCHOR ? undefined : fragment;
}
