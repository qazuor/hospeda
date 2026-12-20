import { hasLiveNonTrialTitle } from './plegable';
import { grantsOf, type ResolveEffectiveSetArgs } from './resolve-effective-set';
import type { SourceGrant } from './types';

/**
 * Reads what the `LISTING`-scope add-ons of an owner grant of one limit key, grouped by the
 * listing they target (HOS-2669). The cached effective set of a `user + vertical` never holds
 * them (`resolveEffectiveSet` drops the `LISTING` sources), so the caller that decides about
 * one listing folds that listing's grants onto it with `foldListingDelta`: contract section 2.7,
 * "the cached tranche plus a per-listing delta".
 *
 * One coverage read answers every listing of the owner, so a page of listings costs one read per
 * owner. Complements fold only under a live non-trial title, exactly as in the cached tranche,
 * so without one the map is empty.
 *
 * @param args - The same ports the effective set resolves with, plus the key.
 * @returns The grants of the key per target listing id.
 */
export async function resolveOwnerListingLimitDeltas(
    args: ResolveEffectiveSetArgs & { readonly key: string }
): Promise<ReadonlyMap<string, readonly SourceGrant[]>> {
    const coverage = await args.billing.coverage({ userId: args.userId, vertical: args.vertical });
    const titled = hasLiveNonTrialTitle({
        sources: coverage.sources.filter(({ scope }) => scope !== 'LISTING')
    });
    const byListing = new Map<string, SourceGrant[]>();
    if (!titled) return byListing;
    for (const source of coverage.sources) {
        if (source.scope !== 'LISTING' || source.target === null) continue;
        const grants = (await grantsOf(args, source)).filter(({ key }) => key === args.key);
        if (grants.length === 0) continue;
        byListing.set(source.target, [...(byListing.get(source.target) ?? []), ...grants]);
    }
    return byListing;
}

/**
 * The grants of one limit key from the `LISTING`-scope add-ons of ONE listing.
 *
 * @param args - See {@link resolveOwnerListingLimitDeltas}, plus the listing.
 * @returns The grants, empty when the listing has none.
 */
export async function resolveListingLimitDelta(
    args: ResolveEffectiveSetArgs & { readonly listingId: string; readonly key: string }
): Promise<readonly SourceGrant[]> {
    return (await resolveOwnerListingLimitDeltas(args)).get(args.listingId) ?? [];
}
