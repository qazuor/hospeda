/**
 * The unit fields of a complex or hotel in a public listing item (HOS-55).
 *
 * The public list, the similar listings and the by-destination listings answer the same item,
 * so the fields are read and built only here.
 */
import {
    findUnitSummariesForPage,
    type ListingUnitSummary,
    type UnitGroupMatchParams
} from '@repo/db';
import type { AccommodationFamily, UnitNoun } from '@repo/schemas';

/** The columns of HOS-55 in a listing row. The domain type does not declare them. */
type FamilyColumns = {
    readonly family?: AccommodationFamily;
    readonly unitNoun?: UnitNoun | null;
};

/** The unit fields of one public item; none of them is present in a common listing. */
export type PublicUnitFields = FamilyColumns & Partial<ListingUnitSummary>;

/** Whether a row is a complex or hotel. */
function hasUnits({ family }: FamilyColumns): boolean {
    return (family ?? 'SINGLE') !== 'SINGLE';
}

/**
 * Unit summary of the page's complexes and hotels, in one query for the page and none when it
 * has only common listings. A failure is thrown: without its summary a complex would look like
 * a common listing.
 *
 * @param input.listings - The page's raw rows.
 * @param input.params - The search that found them, or `{}` when nothing filters by unit.
 * @returns The summary per accommodation id.
 *
 * @example
 * ```ts
 * const summaries = await readUnitSummaries({ listings: rows, params: {} });
 * ```
 */
export async function readUnitSummaries({
    listings,
    params
}: {
    readonly listings: readonly { readonly id: string }[];
    readonly params: UnitGroupMatchParams;
}): Promise<ReadonlyMap<string, ListingUnitSummary>> {
    const accommodationIds = listings
        .filter((listing) => hasUnits(listing as FamilyColumns))
        .map(({ id }) => id);
    if (accommodationIds.length === 0) return new Map();
    return findUnitSummariesForPage({ accommodationIds, params });
}

/**
 * The unit fields of one item. In a common listing they are `undefined`, which removes the raw
 * columns, so its payload stays the one it had before HOS-55.
 *
 * @param input.listing - The raw row.
 * @param input.summary - Its summary from {@link readUnitSummaries}, if any.
 * @returns The fields to spread over the item.
 */
export function buildUnitFields({
    listing,
    summary
}: {
    readonly listing: object;
    readonly summary: ListingUnitSummary | undefined;
}): PublicUnitFields {
    const { family, unitNoun } = listing as FamilyColumns;
    if (!hasUnits({ family })) return { family: undefined, unitNoun: undefined };
    return { family, unitNoun, ...summary };
}
