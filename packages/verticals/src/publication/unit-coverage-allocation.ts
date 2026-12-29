import { PublicationStatusEnum } from '@repo/schemas';
import { allocateUnitSlots } from './publication-order';
import type { PublicationListing } from './publication-types';
import type { PublicationUnit } from './unit-publication-types';

/** A complex or hotel that takes part in the distribution of the cap, with its live units. */
export interface UnitCoverageListing {
    readonly listing: PublicationListing;
    readonly units: readonly PublicationUnit[];
}

/** How the cap leaves one listing. */
export interface UnitCoverageOutcome {
    readonly listing: PublicationListing;
    /** The status it should have. An archived listing with nothing to show stays archived. */
    readonly to: PublicationStatusEnum;
    /** Every unit that holds a place, in service or not. */
    readonly published: readonly PublicationUnit[];
    /** Every unit left without one. */
    readonly stored: readonly PublicationUnit[];
}

/** A unit that is not a draft, which is what competes for a place. */
type SlotUnit = PublicationUnit & { readonly status: 'PUBLISHED' | 'STORED' };

const isSlotUnit = (unit: PublicationUnit): unit is SlotUnit => unit.status !== 'DRAFT';

/**
 * Distributes the cap of one family among the units of the owner's listings (HOS-55). The order is
 * the one of {@link allocateUnitSlots}. Applying it to its own result changes nothing.
 *
 * - A draft unit never takes part.
 * - A unit out of service holds its place like any other. If a listing only has places for units
 *   out of service it is not shown, and nobody takes those places.
 * - An incomplete group only stops a unit from COMING BACK: one that guests see now keeps
 *   competing, as an incomplete common listing does.
 * - A hidden listing without a complete unit cannot come back. It is left out of the result.
 *
 * @param args.listings - The listings that may be shown. The caller sets aside the others
 * @param args.slots - How many units fit; `Infinity` without a cap
 * @param args.keepUnitIds - The units the owner chose. An unknown or draft one is ignored
 * @returns One outcome per listing, the ones with the first places first
 */
export function allocateUnitCoverage(args: {
    readonly listings: readonly UnitCoverageListing[];
    readonly slots: number;
    readonly keepUnitIds?: ReadonlySet<string>;
}): readonly UnitCoverageOutcome[] {
    const entries = args.listings.flatMap(({ listing, units }) => {
        const isShown = listing.publicationStatus === PublicationStatusEnum.PUBLISHED;
        const live = units.filter(isSlotUnit);
        const candidates = live.filter(
            ({ status, missing }) => missing.length === 0 || (isShown && status === 'PUBLISHED')
        );
        return isShown || candidates.length > 0 ? [{ listing, live, candidates }] : [];
    });
    const { published } = allocateUnitSlots({
        units: entries.flatMap(({ candidates }) => candidates),
        slots: args.slots,
        ...(args.keepUnitIds ? { keep: args.keepUnitIds } : {})
    });
    const place = new Map(published.map(({ id }, index) => [id, index]));
    const firstPlace = (outcome: UnitCoverageOutcome): number =>
        Math.min(...outcome.published.map(({ id }) => place.get(id) ?? place.size), place.size);

    return entries
        .map(({ listing, live }): UnitCoverageOutcome => {
            const kept = live.filter(({ id }) => place.has(id));
            return {
                listing,
                to: resolveStatus({ listing, kept }),
                published: kept,
                stored: live.filter(({ id }) => !place.has(id))
            };
        })
        .sort((a, b) => firstPlace(a) - firstPlace(b));
}

/** A listing is shown when a guest would find a unit in service. */
function resolveStatus(args: {
    readonly listing: PublicationListing;
    readonly kept: readonly PublicationUnit[];
}): PublicationStatusEnum {
    if (args.kept.some(({ outOfService }) => !outOfService)) return PublicationStatusEnum.PUBLISHED;
    return args.listing.publicationStatus === PublicationStatusEnum.ARCHIVED
        ? PublicationStatusEnum.ARCHIVED
        : PublicationStatusEnum.UNPUBLISHED_BY_BILLING;
}
