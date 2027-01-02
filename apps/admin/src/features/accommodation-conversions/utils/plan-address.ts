/**
 * The addresses of a conversion (HOS-55, U13.14). Every listing has to be at the one of the target.
 * Pure: the same comparison the API makes, to say it before saving.
 */
import type { ConversionPlan } from '@repo/schemas';
import { buildLocationKey } from '@repo/utils';
import type { ConversionListingData } from '../hooks/useConversionListings';

/** A verified address of the plan. */
export type VerifiedAddress = ConversionPlan['verifiedAddresses'][number];

/**
 * The listings whose address is not the one of the target, or cannot be compared with it. A verified
 * address stands for the one of its listing.
 */
export function findAddressMismatches({
    listings,
    targetId,
    verifiedAddresses
}: {
    readonly listings: ReadonlyMap<string, ConversionListingData>;
    readonly targetId: string;
    readonly verifiedAddresses: readonly VerifiedAddress[];
}): readonly string[] {
    if (listings.size < 2) return [];
    const keys = new Map(
        [...listings].map(([id, { address }]) => [
            id,
            buildLocationKey(verifiedAddresses.find(({ listingId }) => listingId === id) ?? address)
        ])
    );
    const targetKey = keys.get(targetId) ?? null;
    return [...keys].flatMap(([id, key]) =>
        key === null || (targetKey !== null && key !== targetKey) ? [id] : []
    );
}
