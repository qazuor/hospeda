/**
 * What the proposal of a conversion tells about its listings (HOS-55, U13.14). The API answers no
 * list of amenities or photos per listing apart: the proposal has one group per listing, so they
 * are read from there. Pure.
 */
import type { ConversionPlan, ConversionPlanGroup, ConversionPlanUnit } from '@repo/schemas';

/** What a listing brings to the plan, as the proposal has it. */
export interface ListingFacts {
    /** Its data as a group of its own. The id is the one of the proposal. */
    readonly group: ConversionPlanGroup;
    readonly unit: ConversionPlanUnit;
}

/** What the plan is made of. It does not change while the editor is open. */
export interface ConversionFacts {
    readonly targetId: string;
    /** The target already is a complex or hotel: nothing of it is distributed. */
    readonly isExistingTarget: boolean;
    /** The listings that are distributed, in the order of the proposal. */
    readonly listings: ReadonlyMap<string, ListingFacts>;
    /** The listings that have each amenity. */
    readonly amenities: ReadonlyMap<string, ReadonlySet<string>>;
    /** The listing of each photo that can still be placed. */
    readonly photos: ReadonlyMap<string, string>;
    /** Photos that were archived before: the plan names them and cannot bring them back. */
    readonly archivedPhotoIds: ReadonlySet<string>;
    readonly proposal: ConversionPlan;
}

/** Reads the facts out of a proposal the admin has not touched. */
export function readConversionFacts({
    proposal,
    targetId,
    isExistingTarget
}: {
    readonly proposal: ConversionPlan;
    readonly targetId: string;
    readonly isExistingTarget: boolean;
}): ConversionFacts {
    const listingOfGroup = new Map(
        proposal.groups.map(({ id, sourceListingId }) => [id as string, sourceListingId as string])
    );
    const listings = new Map<string, ListingFacts>();
    for (const group of proposal.groups) {
        const unit = proposal.units.find(({ groupId }) => groupId === group.id);
        if (unit) listings.set(group.sourceListingId, { group, unit });
    }
    const photos = new Map<string, string>();
    const archivedPhotoIds = new Set<string>();
    for (const photo of proposal.photos) {
        if (photo.destination === 'ARCHIVED') archivedPhotoIds.add(photo.photoId);
        else if (photo.destination === 'GENERAL') photos.set(photo.photoId, targetId);
        else photos.set(photo.photoId, listingOfGroup.get(photo.groupId) ?? targetId);
    }
    return {
        targetId,
        isExistingTarget,
        listings,
        amenities: new Map(
            proposal.amenities.map((amenity) => [
                amenity.amenityId as string,
                new Set(
                    amenity.scope === 'ALL'
                        ? listings.keys()
                        : amenity.groupIds.flatMap((id) => listingOfGroup.get(id) ?? [])
                )
            ])
        ),
        photos,
        archivedPhotoIds,
        proposal
    };
}
