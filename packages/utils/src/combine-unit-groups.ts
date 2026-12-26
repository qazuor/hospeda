/**
 * Finds the best ways to lodge a party across the unit groups of one listing.
 *
 * Browser-safe: no I/O, no Node APIs, no dependencies, and the input is never mutated.
 *
 * @module combine-unit-groups
 */

/** Smallest party size accepted by {@link combineUnitGroups}. */
const MIN_GUESTS = 1;

/** Largest party size accepted by {@link combineUnitGroups}. */
const MAX_GUESTS = 100;

/** How a unit group is sold: whole units, or one bed at a time (dorms). */
export type UnitGroupSaleMode = 'UNIT' | 'BED';

/** A group of identical units that can take part in a combination. */
export interface CombinableUnitGroup {
    readonly id: string;
    /** People per unit. For a `BED` group, beds per unit. */
    readonly capacity: number;
    /** Price in minor units (centavos): per unit, or per bed for a `BED` group. */
    readonly priceMinor: number;
    readonly currency: string;
    /** Units that can be used. */
    readonly available: number;
    readonly saleMode: UnitGroupSaleMode;
}

/** Input of {@link combineUnitGroups}. */
export interface CombineUnitGroupsInput {
    readonly groups: readonly CombinableUnitGroup[];
    /** The listing's only currency. Prices are never converted. */
    readonly currency: string;
    /** Party size, an integer from 1 to 100. */
    readonly guests: number;
    readonly maxResults: 3;
}

/** How many pieces of one group an option uses: units, or beds for a `BED` group. */
export interface UnitCombinationItem {
    readonly groupId: string;
    readonly count: number;
}

/** One way to lodge the whole party. Items follow the order of the input groups. */
export interface UnitCombinationOption {
    readonly items: readonly UnitCombinationItem[];
    readonly totalMinor: number;
    /** Places the option provides, always at least the party size. */
    readonly places: number;
}

/** Result of {@link combineUnitGroups}. */
export interface CombineUnitGroupsResult {
    /** Every available place in the listing, whatever the party size. */
    readonly maxGuests: number;
    /** Best options first. Empty when the listing cannot lodge the party. */
    readonly options: readonly UnitCombinationOption[];
}

/** A group reduced to interchangeable pieces. A dorm becomes pieces of capacity 1. */
interface PieceGroup {
    readonly id: string;
    /** Index in the input, used as the last tie-breaker. */
    readonly position: number;
    readonly capacity: number;
    readonly priceMinor: number;
    readonly pieces: number;
}

/** Pieces taken from the group at `position`. */
interface Pick {
    readonly position: number;
    readonly count: number;
}

/** The part of a combination that is compared before looking at its groups. */
interface CombinationCost {
    readonly totalMinor: number;
    readonly places: number;
    readonly pieces: number;
}

/** A partial or complete combination. `picks` is sorted by position, without zero counts. */
interface Combination extends CombinationCost {
    readonly picks: readonly Pick[];
}

/** Lower total, then fewer places (fewer empty ones), then fewer pieces. */
function compareCosts(a: CombinationCost, b: CombinationCost): number {
    return a.totalMinor - b.totalMinor || a.places - b.places || a.pieces - b.pieces;
}

/** Compares counts group by group in input order: the one using more of the first goes first. */
function comparePicks(a: readonly Pick[], b: readonly Pick[]): number {
    const shared = Math.min(a.length, b.length);
    for (let i = 0; i < shared; i++) {
        const order = comparePick(a[i] as Pick, b[i] as Pick);
        if (order !== 0) {
            return order;
        }
    }
    return b.length - a.length;
}

/** The earlier group goes first; within one group, the larger count does. */
function comparePick(a: Pick, b: Pick): number {
    return a.position - b.position || b.count - a.count;
}

/**
 * Same result as `comparePicks(addPick(picks, pick), other)`, without building the list.
 * When every price ties this runs hundreds of thousands of times, so it must not allocate.
 */
function compareExtendedPicks(picks: readonly Pick[], pick: Pick, other: readonly Pick[]): number {
    let offset = 0;
    for (let i = 0; i < other.length; i++) {
        const existing = picks[i - offset];
        const isPickNext = offset === 0 && (!existing || existing.position > pick.position);
        const current = isPickNext ? pick : existing;
        if (!current) {
            return 1;
        }
        const order = comparePick(current, other[i] as Pick);
        if (order !== 0) {
            return order;
        }
        if (isPickNext) {
            offset = 1;
        }
    }
    return other.length - (picks.length + 1);
}

/**
 * Total order over combinations. Adding the same pieces to two combinations never
 * changes which one goes first, which is what makes pruning the partial ones exact.
 */
function compareCombinations(a: Combination, b: Combination): number {
    return compareCosts(a, b) || comparePicks(a.picks, b.picks);
}

/** Returns `picks` plus a new pick, keeping the position order. */
function addPick(picks: readonly Pick[], pick: Pick): readonly Pick[] {
    const index = picks.findIndex((existing) => existing.position > pick.position);
    return index === -1
        ? [...picks, pick]
        : [...picks.slice(0, index), pick, ...picks.slice(index)];
}

/**
 * Returns the ranking with `base` + `count` pieces of `group` in its place, cut to `limit`.
 * Returns the same array when the new combination does not make it.
 */
function rankExtension({
    ranking,
    base,
    group,
    count,
    limit
}: {
    readonly ranking: readonly Combination[];
    readonly base: Combination;
    readonly group: PieceGroup;
    readonly count: number;
    readonly limit: number;
}): readonly Combination[] {
    const cost: CombinationCost = {
        totalMinor: base.totalMinor + count * group.priceMinor,
        places: base.places + count * group.capacity,
        pieces: base.pieces + count
    };
    const pick: Pick = { position: group.position, count };
    const worst = ranking.length >= limit ? ranking[ranking.length - 1] : undefined;
    if (worst) {
        const order =
            compareCosts(cost, worst) || compareExtendedPicks(base.picks, pick, worst.picks);
        if (order > 0) {
            return ranking;
        }
    }
    const candidate: Combination = { ...cost, picks: addPick(base.picks, pick) };
    return [...ranking, candidate].sort(compareCombinations).slice(0, limit);
}

/**
 * Ranks every base extended with the same pieces. Bases come best first and extending
 * them keeps their order, so once one does not make it none of the rest will.
 */
function rankExtensions({
    ranking,
    bases,
    group,
    count,
    limit
}: {
    readonly ranking: readonly Combination[];
    readonly bases: readonly Combination[];
    readonly group: PieceGroup;
    readonly count: number;
    readonly limit: number;
}): readonly Combination[] {
    let ranked = ranking;
    for (const base of bases) {
        const extended = rankExtension({ ranking: ranked, base, group, count, limit });
        if (extended === ranked) {
            break;
        }
        ranked = extended;
    }
    return ranked;
}

/** Turns the input groups into pieces, dropping the ones that provide no place. */
function toPieceGroups(groups: readonly CombinableUnitGroup[]): readonly PieceGroup[] {
    return groups
        .map((group, position) => ({
            id: group.id,
            position,
            capacity: group.saleMode === 'BED' ? 1 : group.capacity,
            priceMinor: group.priceMinor,
            pieces: group.saleMode === 'BED' ? group.available * group.capacity : group.available
        }))
        .filter(({ capacity, pieces }) => capacity > 0 && pieces > 0);
}

/**
 * Returns up to `maxResults` ways to lodge a party in the units of a listing.
 *
 * Every option has enough places, stays within what is available, and has no spare
 * piece: removing any of them leaves someone out. A single unit that is enough is also
 * an option, so "there are options" is equivalent to "the listing can lodge the party".
 *
 * Options are sorted by lower total, fewer empty places, fewer pieces, and then by the
 * order of the input groups. The result is exact, not a heuristic.
 *
 * @param input - The groups, the listing currency, the party size and the result limit
 * @returns The listing's total places and the best options
 * @throws {RangeError} When `guests` is not an integer from 1 to 100
 * @throws {Error} When a group is priced in a currency other than `currency`
 *
 * @example
 * ```ts
 * combineUnitGroups({
 *   groups: [
 *     { id: 'a', capacity: 4, priceMinor: 100, currency: 'ARS', available: 2, saleMode: 'UNIT' }
 *   ],
 *   currency: 'ARS',
 *   guests: 6,
 *   maxResults: 3
 * });
 * // { maxGuests: 8, options: [{ items: [{ groupId: 'a', count: 2 }], totalMinor: 200, places: 8 }] }
 * ```
 */
export function combineUnitGroups({
    groups,
    currency,
    guests,
    maxResults
}: CombineUnitGroupsInput): CombineUnitGroupsResult {
    if (!Number.isInteger(guests) || guests < MIN_GUESTS || guests > MAX_GUESTS) {
        throw new RangeError(
            `guests must be an integer from ${MIN_GUESTS} to ${MAX_GUESTS}, got ${guests}`
        );
    }
    const foreign = groups.find((group) => group.currency !== currency);
    if (foreign) {
        throw new Error(
            `Unit group "${foreign.id}" is priced in ${foreign.currency}, expected ${currency}`
        );
    }

    const pieceGroups = toPieceGroups(groups);
    const maxGuests = pieceGroups.reduce((sum, group) => sum + group.pieces * group.capacity, 0);
    if (maxGuests < guests) {
        return { maxGuests, options: [] };
    }

    // Largest pieces first: the group being added is always the smallest piece of the
    // combination, so checking that one of its pieces is not spare covers all of them.
    const largestFirst = [...pieceGroups].sort(
        (a, b) => b.capacity - a.capacity || a.position - b.position
    );

    // best[t]: the best ways to get exactly `t` places with the groups seen so far.
    let best: readonly (readonly Combination[])[] = Array.from({ length: guests }, (_, places) =>
        places === 0 ? [{ totalMinor: 0, places: 0, pieces: 0, picks: [] }] : []
    );
    let complete: readonly Combination[] = [];

    for (const group of largestFirst) {
        // `best` is read as it was before this group. Updating it in place would add the
        // same group twice and go over what is available.
        const next = [...best];
        for (const [seated, bases] of best.entries()) {
            if (bases.length === 0) {
                continue;
            }
            // Hot loop: spreading shared arguments here made the worst case 3 times slower.
            for (let count = 1; count <= group.pieces; count++) {
                const places = seated + count * group.capacity;
                if (places >= guests) {
                    // The first count that is enough leaves no spare piece; any other would.
                    complete = rankExtensions({
                        ranking: complete,
                        bases,
                        group,
                        count,
                        limit: maxResults
                    });
                    break;
                }
                next[places] = rankExtensions({
                    ranking: next[places] ?? [],
                    bases,
                    group,
                    count,
                    limit: maxResults
                });
            }
        }
        best = next;
    }

    return {
        maxGuests,
        options: complete.map(({ picks, totalMinor, places }) => ({
            items: picks.map(({ position, count }) => ({
                groupId: (groups[position] as CombinableUnitGroup).id,
                count
            })),
            totalMinor,
            places
        }))
    };
}
