/**
 * The rest of the changes of a conversion plan (HOS-55, U13.14): category, amenities, photos,
 * addresses and prices. Pure.
 */
import {
    ACCOMMODATION_TYPES_BY_FAMILY,
    type AccommodationConversionTargetFamily,
    type ConversionPlan
} from '@repo/schemas';
import { UNIT_NOUNS_BY_FAMILY } from '@/features/accommodations/utils/create-family';
import { groupsForFamily } from './plan-groups';

/** The category of a plan, with a class and a word it allows. */
export function changeFamily({
    plan,
    family
}: {
    readonly plan: ConversionPlan;
    readonly family: AccommodationConversionTargetFamily;
}): ConversionPlan {
    const types = ACCOMMODATION_TYPES_BY_FAMILY[family];
    const nouns = UNIT_NOUNS_BY_FAMILY[family];
    return {
        ...plan,
        family,
        type: types.includes(plan.type) ? plan.type : (types[0] ?? plan.type),
        unitNoun: nouns.includes(plan.unitNoun) ? plan.unitNoun : (nouns[0] ?? plan.unitNoun),
        groups: groupsForFamily({ groups: plan.groups, family })
    };
}

/** Makes an amenity of the whole place, or of the units of some groups. Never of none. */
export function placeAmenity({
    plan,
    amenityId,
    groupIds
}: {
    readonly plan: ConversionPlan;
    readonly amenityId: string;
    /** `null` for the whole place. */
    readonly groupIds: readonly string[] | null;
}): ConversionPlan {
    if (groupIds?.length === 0) return plan;
    return {
        ...plan,
        amenities: plan.amenities.map((amenity) =>
            amenity.amenityId === amenityId
                ? ((groupIds
                      ? { scope: 'UNIT', amenityId, groupIds: [...new Set(groupIds)] }
                      : { scope: 'ALL', amenityId }) as typeof amenity)
                : amenity
        )
    };
}

/** Where a photo goes: `GENERAL`, `ARCHIVED` or the id of a group. */
export type PhotoPlace = 'GENERAL' | 'ARCHIVED' | (string & {});

/** Gives a photo its only destination. A cover that leaves the general gallery stops being it. */
export function placePhoto({
    plan,
    photoId,
    place
}: {
    readonly plan: ConversionPlan;
    readonly photoId: string;
    readonly place: PhotoPlace;
}): ConversionPlan {
    return {
        ...plan,
        coverPhotoId:
            plan.coverPhotoId === photoId && place !== 'GENERAL' ? null : plan.coverPhotoId,
        photos: plan.photos.map((photo) => {
            if (photo.photoId !== photoId) return photo;
            return (
                place === 'GENERAL' || place === 'ARCHIVED'
                    ? { destination: place, photoId }
                    : { destination: 'GROUP', photoId, groupId: place }
            ) as typeof photo;
        })
    };
}

/** Saves, or with `null` removes, what was written about one listing. */
export function setForListing<T extends { readonly listingId: string }>({
    entries,
    listingId,
    entry
}: {
    readonly entries: readonly T[];
    readonly listingId: string;
    readonly entry: T | null;
}): T[] {
    const isNew = !entries.some((one) => one.listingId === listingId);
    if (isNew) return entry ? [...entries, entry] : [...entries];
    return entries.flatMap((one) => (one.listingId === listingId ? (entry ? [entry] : []) : [one]));
}
