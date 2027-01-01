/**
 * @file unit-finder-model.ts
 * @description Which unit groups of a complex or hotel are enough for a party, alone or together
 * (HOS-55). Pure and free of Zod: it runs in the visitor's browser each time they change something.
 *
 * The combinations come from `combineUnitGroups`, the same function the search agrees with and the
 * chat uses. It is imported from its own subpath: the `@repo/utils` barrel reaches modules that
 * read `process`, which does not exist in a browser.
 */

import {
    type CombinableUnitGroup,
    combineUnitGroups,
    type UnitCombinationItem,
    type UnitGroupSaleMode
} from '@repo/utils/combine-unit-groups';
import type { UnitLimits } from './search-carryover';
import type { FreeUnitCounts } from './unit-availability-api';

/** Largest party the finder combines units for. */
export const MAX_FINDER_GUESTS = 100;

/** How many combinations the finder suggests. */
const MAX_COMBINATIONS = 3;

/** What the finder knows of a group. */
export interface UnitFinderGroup {
    readonly id: string;
    readonly name: string;
    /** Language of the name, when it is not the one of the page. */
    readonly nameLang?: string;
    /** People per unit, or beds per dorm. `null` when the owner did not say. */
    readonly capacity: number | null;
    /** Cents per unit, or per bed of a dorm. `null` without a price in the listing's currency. */
    readonly priceMinor: number | null;
    /** `null` when the owner did not say. */
    readonly bedrooms: number | null;
    readonly bathrooms: number | null;
    /** Units in service. */
    readonly available: number;
    readonly saleMode: UnitGroupSaleMode;
    readonly amenityIds: readonly string[];
}

/** One way to lodge the whole party with several units. */
export interface UnitFinderOption {
    readonly items: readonly UnitCombinationItem[];
    readonly places: number;
    /** Cents per night for everything, or `null` when one of its groups has no price. */
    readonly totalMinor: number | null;
    /** No other way to combine the units costs less. */
    readonly isCheapest: boolean;
}

/** What the visitor sees. `cardIds` are the cards on show, in order. */
export type UnitFinderResult = { readonly cardIds: readonly string[] } & (
    | { readonly kind: 'all' }
    /** Single units that are enough, or that have what was asked when there is no party size. */
    | { readonly kind: 'fit' }
    | { readonly kind: 'combine'; readonly options: readonly UnitFinderOption[] }
    /** The party is larger than the place, or than what the finder combines. */
    | { readonly kind: 'max'; readonly maxGuests: number }
    /** No group meets every filter. */
    | { readonly kind: 'noMatch' }
    /** The party fits in the place, but not in the groups that meet the filters. */
    | { readonly kind: 'noRoom' }
    /** It would fit, but too little of it is free every night of the stay. */
    | { readonly kind: 'noFreeRoom' }
);

/**
 * Whether one unit of a group is within the limits, as the search judges it
 * (`unit-group-match-clause.ts` in `@repo/db`): the price of a dorm is the one of a bed, and a
 * value the owner did not state is never within a limit.
 */
function isWithinLimits(group: UnitFinderGroup, limits: UnitLimits): boolean {
    const price = group.priceMinor === null ? null : group.priceMinor / 100;
    const isAtLeast = (value: number | null, limit: number | undefined): boolean =>
        limit === undefined || (value !== null && value >= limit);
    const isAtMost = (value: number | null, limit: number | undefined): boolean =>
        limit === undefined || (value !== null && value <= limit);
    return (
        isAtLeast(price, limits.minPrice) &&
        isAtMost(price, limits.maxPrice) &&
        isAtMost(group.capacity, limits.maxGuests) &&
        isAtLeast(group.bedrooms, limits.minBedrooms) &&
        isAtMost(group.bedrooms, limits.maxBedrooms) &&
        isAtLeast(group.bathrooms, limits.minBathrooms) &&
        isAtMost(group.bathrooms, limits.maxBathrooms)
    );
}

/**
 * How many people fit in the given groups together.
 *
 * @param input.groups - The groups; one without a capacity adds nothing.
 */
export function countPlaces({ groups }: { readonly groups: readonly UnitFinderGroup[] }): number {
    return groups.reduce(
        (total, { capacity, available }) => total + (capacity ?? 0) * Math.max(available, 0),
        0
    );
}

/**
 * The last number the visitor can ask for: one more than the places, so that a larger party
 * reads how many fit instead of finding a button that does nothing.
 *
 * @param input.groups - Every group of the listing.
 * @returns A number up to {@link MAX_FINDER_GUESTS}, or 0 when no group has a capacity.
 */
export function getMaxSelectableGuests({
    groups
}: {
    readonly groups: readonly UnitFinderGroup[];
}): number {
    const places = countPlaces({ groups });
    return places === 0 ? 0 : Math.min(places + 1, MAX_FINDER_GUESTS);
}

/** Whether one unit of the group, or one dorm, is enough. */
function isEnoughAlone(group: UnitFinderGroup, guests: number): boolean {
    return group.available > 0 && group.capacity !== null && group.capacity >= guests;
}

/** The order of the combinations, for single units: lower total, then fewer empty places. */
function sortByFit(groups: readonly UnitFinderGroup[], guests: number): readonly UnitFinderGroup[] {
    const total = ({ priceMinor, saleMode }: UnitFinderGroup): number =>
        priceMinor === null
            ? Number.POSITIVE_INFINITY
            : priceMinor * (saleMode === 'BED' ? guests : 1);
    const places = ({ capacity, saleMode }: UnitFinderGroup): number =>
        saleMode === 'BED' ? guests : (capacity ?? 0);
    return [...groups].sort((a, b) => {
        const [totalA, totalB] = [total(a), total(b)];
        return totalA === totalB ? places(a) - places(b) : totalA < totalB ? -1 : 1;
    });
}

/** Runs `combineUnitGroups` over groups already known to share one currency. */
function combine({
    groups,
    guests,
    readPrice
}: {
    readonly groups: readonly UnitFinderGroup[];
    readonly guests: number;
    readonly readPrice: (group: UnitFinderGroup) => number;
}) {
    // The caller dropped any price in another currency, so the code only has to be the same.
    const currency = 'LISTING';
    return combineUnitGroups({
        groups: groups.map(
            (group): CombinableUnitGroup => ({
                id: group.id,
                capacity: group.capacity ?? 0,
                priceMinor: readPrice(group),
                currency,
                available: group.available,
                saleMode: group.saleMode
            })
        ),
        currency,
        guests,
        maxResults: MAX_COMBINATIONS
    }).options;
}

/**
 * The best combinations. A total is never made up: groups without a price only take part when the
 * ones that have it are not enough, and then no option shows a total.
 */
function findOptions({
    groups,
    guests
}: {
    readonly groups: readonly UnitFinderGroup[];
    readonly guests: number;
}): readonly UnitFinderOption[] {
    const priced = groups.filter(({ priceMinor }) => priceMinor !== null);
    const options = combine({
        groups: priced,
        guests,
        readPrice: ({ priceMinor }) => priceMinor ?? 0
    });
    if (options.length > 0) {
        return options.map((option, index) => ({
            ...option,
            isCheapest: index === 0 && priced.length === groups.length
        }));
    }
    return combine({ groups, guests, readPrice: () => 0 }).map(({ items, places }) => ({
        items,
        places,
        totalMinor: null,
        isCheapest: false
    }));
}

/**
 * Says what to show for a party size, a set of filters and, when it is known, what is free.
 *
 * @param input.groups - Every group of the listing, in the owner's order.
 * @param input.guests - Party size, or `null` when the visitor did not say.
 * @param input.amenityIds - The amenities every suggested unit must have.
 * @param input.limits - The limits every suggested unit must be within.
 * @param input.freeCounts - Units free for the whole stay. Omit it when there are no dates or the
 * answer is not known: then the result says nothing about them.
 * @returns The result, with the cards on show.
 *
 * @example
 * ```ts
 * resolveUnitFinder({ groups, guests: 8, amenityIds: [] });
 * // { kind: 'combine', cardIds: [...], options: [{ items: [{ groupId, count: 2 }], ... }] }
 * ```
 */
export function resolveUnitFinder({
    groups,
    guests,
    amenityIds,
    limits = {},
    freeCounts
}: {
    readonly groups: readonly UnitFinderGroup[];
    readonly guests: number | null;
    readonly amenityIds: readonly string[];
    readonly limits?: UnitLimits;
    readonly freeCounts?: FreeUnitCounts;
}): UnitFinderResult {
    const inService = groups.filter(
        (group) =>
            amenityIds.every((amenityId) => group.amenityIds.includes(amenityId)) &&
            isWithinLimits(group, limits)
    );
    if (inService.length === 0) return { kind: 'noMatch', cardIds: [] };

    const matching = freeCounts
        ? inService
              .map((group) => ({ ...group, available: freeCounts.get(group.id) ?? 0 }))
              .filter(({ available }) => available > 0)
        : inService;
    const cardIds = matching.map(({ id }) => id);
    if (guests === null) {
        if (matching.length === 0) return { kind: 'noFreeRoom', cardIds };
        const isNarrowed =
            amenityIds.length > 0 || Object.keys(limits).length > 0 || freeCounts !== undefined;
        return { kind: isNarrowed ? 'fit' : 'all', cardIds };
    }

    const alone = matching.filter((group) => isEnoughAlone(group, guests));
    if (alone.length > 0) {
        return { kind: 'fit', cardIds: sortByFit(alone, guests).map(({ id }) => id) };
    }
    const matchingPlaces = countPlaces({ groups: matching });
    if (matchingPlaces < guests) {
        const maxGuests = countPlaces({ groups });
        if (maxGuests < guests) return { kind: 'max', maxGuests, cardIds };
        // Without the dates it would fit: the filters are not to blame.
        const isForDates = countPlaces({ groups: inService }) >= guests;
        return { kind: isForDates ? 'noFreeRoom' : 'noRoom', cardIds };
    }
    if (guests > MAX_FINDER_GUESTS) return { kind: 'max', maxGuests: matchingPlaces, cardIds };
    return { kind: 'combine', options: findOptions({ groups: matching, guests }), cardIds };
}
