/**
 * Adds common listings to a complex or hotel that already exists (HOS-55, U13.12, docs/06 section
 * 4). It takes the place of `convert-target-listing` when the listing that stays already has units:
 * nothing it has changes, only what it shows from its units, which is worked out at the end.
 *
 * @module services/accommodation-conversion/merge-into-existing
 */
import { accommodationUnitGroups, accommodationUnits } from '@repo/db';
import { type ApplyConversionContext, checkedConversion } from './apply-conversion-types';
import { currencyOfExisting, effectivePlanGroups } from './conversion-impediments';
import type { ConversionListing } from './conversion-source-reader';

/** The place after the last of some rows. */
const afterLast = (rows: readonly { readonly sortOrder: number }[]): number =>
    Math.max(-1, ...rows.map(({ sortOrder }) => sortOrder)) + 1;

/**
 * Creates one unit per origin, in a new group with its data or in one the listing already has, after
 * everything that is there. A unit starts as a draft, with the first publication of its listing.
 *
 * @param input.ctx - The context of the application
 * @param input.target - The complex or hotel, as it was read under the locks
 */
export async function addUnitsToExisting({
    ctx,
    target
}: {
    readonly ctx: ApplyConversionContext;
    readonly target: ConversionListing;
}): Promise<void> {
    const { tx, actor, counts } = ctx;
    const { source, plan } = checkedConversion(ctx);
    const audit = { createdById: actor.id, updatedById: actor.id, accommodationId: target.id };
    const groups = effectivePlanGroups(plan);
    if (groups.length > 0) {
        const first = afterLast(target.groups);
        await tx.insert(accommodationUnitGroups).values(
            groups.map(({ sourceListingId: _source, ...group }, index) => ({
                ...group,
                ...audit,
                // Every group of a listing has the same one, also while it has no price.
                currency: group.priceMinor === null ? currencyOfExisting(target) : group.currency,
                sortOrder: first + index
            }))
        );
    }
    const first = afterLast(target.units);
    await tx.insert(accommodationUnits).values(
        plan.units.map(({ id, groupId, name, sourceListingId }, index) => ({
            ...audit,
            id,
            unitGroupId: groupId,
            name,
            sortOrder: first + index,
            firstPublishedAt:
                source.listings.find((listing) => listing.id === sourceListingId)
                    ?.firstPublishedAt ?? null
        }))
    );
    counts.groups = groups.length;
    counts.units = plan.units.length;
}
