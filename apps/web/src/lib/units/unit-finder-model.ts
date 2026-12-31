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
    /** No group has every amenity. */
    | { readonly kind: 'noMatch' }
    /** The party fits in the place, but not in the groups that have the amenities. */
    | { readonly kind: 'noRoom' }
);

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
 * Says what to show for a party size and a set of amenities.
 *
 * @param input.groups - Every group of the listing, in the owner's order.
 * @param input.guests - Party size, or `null` when the visitor did not say.
 * @param input.amenityIds - The amenities every suggested unit must have.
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
    amenityIds
}: {
    readonly groups: readonly UnitFinderGroup[];
    readonly guests: number | null;
    readonly amenityIds: readonly string[];
}): UnitFinderResult {
    const matching = groups.filter((group) =>
        amenityIds.every((amenityId) => group.amenityIds.includes(amenityId))
    );
    const cardIds = matching.map(({ id }) => id);
    if (matching.length === 0) return { kind: 'noMatch', cardIds };
    if (guests === null) return { kind: amenityIds.length > 0 ? 'fit' : 'all', cardIds };

    const alone = matching.filter((group) => isEnoughAlone(group, guests));
    if (alone.length > 0) {
        return { kind: 'fit', cardIds: sortByFit(alone, guests).map(({ id }) => id) };
    }
    const matchingPlaces = countPlaces({ groups: matching });
    if (matchingPlaces < guests) {
        const maxGuests = countPlaces({ groups });
        return maxGuests < guests
            ? { kind: 'max', maxGuests, cardIds }
            : { kind: 'noRoom', cardIds };
    }
    if (guests > MAX_FINDER_GUESTS) return { kind: 'max', maxGuests: matchingPlaces, cardIds };
    return { kind: 'combine', options: findOptions({ groups: matching, guests }), cardIds };
}
