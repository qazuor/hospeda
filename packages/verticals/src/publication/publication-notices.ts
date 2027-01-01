import type { PublicationVertical } from './publication-types';
import type { UnitFamily } from './unit-publication-types';

/** Email outbox template for PB3/PB7 restitution. */
export const LISTING_RESTITUTION_TEMPLATE = 'verticals.listing-restitution';

/** Identifies the listings restored and the candidates that remained over quota. */
export interface ListingRestitutionPayload {
    readonly vertical: PublicationVertical;
    readonly restoredListingIds: readonly string[];
    readonly notRestoredListingIds: readonly string[];
    readonly criterion: 'LAST_FELL_FIRST_BACK';
    /**
     * The ids above that are complexes or hotels, which come back in another order than common
     * listings (HOS-55). Absent when there is none, and in the rows queued before units.
     */
    readonly unitListingIds?: readonly string[];
}

/** Builds the stable notice payload for one restitution transition. */
export function buildRestitutionPayload(args: {
    readonly vertical: PublicationVertical;
    readonly restoredListingIds: readonly string[];
    readonly notRestoredListingIds: readonly string[];
    readonly unitListingIds?: readonly string[];
}): ListingRestitutionPayload {
    const unitListingIds = args.unitListingIds ?? [];
    return {
        vertical: args.vertical,
        restoredListingIds: [...args.restoredListingIds],
        notRestoredListingIds: [...args.notRestoredListingIds],
        // Historical name kept as an opaque id: queued outbox rows already carry it (HOS-1984).
        criterion: 'LAST_FELL_FIRST_BACK',
        ...(unitListingIds.length > 0 ? { unitListingIds: [...unitListingIds] } : {})
    };
}

/** Email outbox template that tells which units stayed shown and which ones were stored (HOS-55). */
export const UNIT_DOWNGRADE_APPLIED_TEMPLATE = 'verticals.unit-downgrade-applied';

/** Who kept the places when units were left over. */
export type UnitKeepCriterion = 'CHOSEN' | 'CHOSEN_THEN_OLDEST' | 'OLDEST';

/** What one listing shows after the change, in ids. Names are read when the mail is rendered. */
export interface UnitChangeListing {
    readonly listingId: string;
    /** Every unit that holds a place, the ones that came back included. */
    readonly publishedUnitIds: readonly string[];
    /** Only the units this change stored. */
    readonly storedUnitIds: readonly string[];
    /** Only the units this change brought back. */
    readonly returnedUnitIds: readonly string[];
}

/** What changed under the cap of one family. */
export interface UnitChangeFamily {
    readonly family: UnitFamily;
    /** How many units fit; `null` without a cap. */
    readonly limit: number | null;
    /** `null` when nothing was stored. */
    readonly keptBy: UnitKeepCriterion | null;
    readonly listings: readonly UnitChangeListing[];
}

/** Payload of {@link UNIT_DOWNGRADE_APPLIED_TEMPLATE}. */
export interface UnitDowngradeAppliedPayload {
    readonly families: readonly UnitChangeFamily[];
}

/**
 * Words the change of one family, or `null` when no unit changed: that is what keeps a second
 * recalculation from sending anything (AC-16.12).
 *
 * @param args.slots - How many units fit; `Infinity` without a cap
 * @param args.keepUnitIds - The units the owner chose, when this run knows them
 */
export function buildUnitChangeFamily(args: {
    readonly family: UnitFamily;
    readonly slots: number;
    readonly listings: readonly UnitChangeListing[];
    readonly keepUnitIds?: ReadonlySet<string>;
}): UnitChangeFamily | null {
    const { family, slots, listings, keepUnitIds } = args;
    const hasStored = listings.some(({ storedUnitIds }) => storedUnitIds.length > 0);
    const hasReturned = listings.some(({ returnedUnitIds }) => returnedUnitIds.length > 0);
    if (!hasStored && !hasReturned) return null;
    const published = listings.flatMap(({ publishedUnitIds }) => publishedUnitIds);
    const chosen = published.filter((id) => keepUnitIds?.has(id)).length;
    return {
        family,
        limit: Number.isFinite(slots) ? Math.max(0, slots) : null,
        keptBy: hasStored ? resolveKeptBy({ chosen, published: published.length }) : null,
        listings: listings.filter(
            ({ publishedUnitIds, storedUnitIds }) =>
                publishedUnitIds.length + storedUnitIds.length > 0
        )
    };
}

function resolveKeptBy(args: {
    readonly chosen: number;
    readonly published: number;
}): UnitKeepCriterion {
    if (args.chosen === 0) return 'OLDEST';
    return args.chosen === args.published ? 'CHOSEN' : 'CHOSEN_THEN_OLDEST';
}
