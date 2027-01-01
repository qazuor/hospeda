/**
 * @file unit-finder-filters.ts
 * @description What is set in the unit finder of a complex or hotel (HOS-55), and how a search
 * turns into it. Pure: it runs in the visitor's browser.
 */

import {
    QUICK_AMENITIES,
    UNIT_LIMITS,
    type UnitLimit,
    type UnitLimits,
    type UnitSearch,
    type UnitStay
} from './search-carryover';
import type { UnitFinderData } from './unit-finder-data';
import { countPlaces, type UnitFinderGroup } from './unit-finder-model';

/** What is set in the finder. */
export interface UnitFinderFilters {
    /** 0 when the visitor did not say. */
    readonly guests: number;
    readonly amenityIds: readonly string[];
    readonly limits: UnitLimits;
    readonly stay: UnitStay | null;
}

/** The finder as the server draws it. */
export const NO_FILTERS: UnitFinderFilters = { guests: 0, amenityIds: [], limits: {}, stay: null };

/** What a group has to state for a limit to say anything about it. */
const LIMITED_VALUES: Readonly<
    Record<UnitLimit, 'priceMinor' | 'capacity' | 'bedrooms' | 'bathrooms'>
> = {
    minPrice: 'priceMinor',
    maxPrice: 'priceMinor',
    maxGuests: 'capacity',
    minBedrooms: 'bedrooms',
    maxBedrooms: 'bedrooms',
    minBathrooms: 'bathrooms',
    maxBathrooms: 'bathrooms'
};

/**
 * Turns a search into the filters of a listing. What the whole place already meets, and what this
 * listing cannot be judged by, is left out instead of being shown as if it ruled something out:
 * an unknown amenity, a price in another currency, or a value that no group states.
 *
 * @param input.search - What the address says.
 * @param input.data - The listing.
 */
export function toUnitFinderFilters({
    search,
    data
}: {
    readonly search: UnitSearch;
    readonly data: UnitFinderData;
}): UnitFinderFilters {
    const { groups, currency, amenities, searchAmenities, quickAmenities } = data;
    const isOtherCurrency = search.currency !== undefined && search.currency !== currency;
    const isStated = (limit: UnitLimit): boolean => {
        const value = LIMITED_VALUES[limit];
        if (value === 'priceMinor' && isOtherCurrency) return false;
        return groups.some((group: UnitFinderGroup) => group[value] !== null);
    };
    const limits = Object.fromEntries(
        UNIT_LIMITS.filter((limit) => search.limits[limit] !== undefined && isStated(limit)).map(
            (limit) => [limit, search.limits[limit]]
        )
    );
    const known = new Set([...amenities, ...searchAmenities].map(({ id }) => id));
    const amenityIds = search.amenityIds.flatMap((id) => {
        const quick = QUICK_AMENITIES.find((name) => name === id);
        return quick ? (quickAmenities[quick] ?? []) : known.has(id) ? id : [];
    });
    return {
        guests: countPlaces({ groups }) > 0 ? (search.guests ?? 0) : 0,
        amenityIds: [...new Set(amenityIds)],
        limits,
        stay: search.stay
    };
}

/**
 * Turns the filters back into a search, to write it in the address.
 *
 * @param input.filters - What is set.
 * @param input.currency - The currency of the listing, which a price limit is in.
 */
export function toUnitSearch({
    filters: { guests, limits, amenityIds, stay },
    currency
}: {
    readonly filters: UnitFinderFilters;
    readonly currency: string;
}): UnitSearch {
    const hasPrice = limits.minPrice !== undefined || limits.maxPrice !== undefined;
    return {
        guests: guests || null,
        limits,
        ...(hasPrice ? { currency } : {}),
        amenityIds,
        stay
    };
}
