/**
 * Whether a plan fits the listings of its conversion (HOS-55, U13.6). The schema already checked
 * the plan by itself; this needs what was read from the database. Pure.
 *
 * @module services/accommodation-conversion/conversion-plan-check
 */
import type { ConversionPlan } from '@repo/schemas';
import {
    MAX_UNIT_GROUPS_PER_LISTING,
    MAX_UNITS_PER_LISTING
} from '../accommodation-unit/unit-listing-lock';
import { type ConversionSource, existingTargetOf } from './conversion-source-reader';

/** Why a plan does not fit. `ids` are the rows it is about. */
export interface ConversionPlanProblem {
    readonly reason:
        | 'TOO_MANY_GROUPS'
        | 'TOO_MANY_UNITS'
        | 'UNKNOWN_LISTING'
        | 'LISTING_WITHOUT_UNIT'
        | 'UNKNOWN_PHOTO'
        | 'PHOTO_WITHOUT_DESTINATION'
        | 'PHOTO_ALREADY_ARCHIVED'
        | 'COVER_NOT_APPROVED'
        | 'UNKNOWN_AMENITY'
        | 'AMENITY_WITHOUT_SCOPE'
        | 'UNKNOWN_FEATURE'
        | 'UNKNOWN_GROUP'
        | 'REPEATED_UNIT_NAME'
        | 'UNIT_WITHOUT_LISTING'
        | 'TARGET_CHANGED';
    readonly ids: readonly string[];
}

/** The different values of `items` that are not in `known`. */
const missingFrom = (items: Iterable<string>, known: ReadonlySet<string>): string[] =>
    [...new Set(items)].filter((id) => !known.has(id));

/** The key under which the database compares unit names. */
const comparableName = (name: string): string => name.trim().toLowerCase();

/**
 * The problems only a target that already is a complex or hotel has: the plan may add to it, one unit
 * per origin, and change nothing of it.
 */
function existingTargetProblems(
    plan: ConversionPlan,
    target: ConversionSource['listings'][number]
): readonly ConversionPlanProblem[] {
    const isChanged =
        plan.family !== target.family ||
        plan.type !== target.type ||
        plan.unitNoun !== target.unitNoun ||
        plan.coverPhotoId !== null ||
        plan.addedFeatureIds.length > 0 ||
        plan.amenities.some(({ scope }) => scope === 'ALL') ||
        Object.values(plan.texts).some((id) => id !== target.id);
    return [
        { reason: 'TARGET_CHANGED', ids: isChanged ? [target.id] : [] },
        {
            reason: 'UNIT_WITHOUT_LISTING',
            ids: plan.units.flatMap(({ id, sourceListingId }) => (sourceListingId ? [] : [id]))
        }
    ];
}

/**
 * Lists every way in which a plan does not fit its conversion. Each listing, photo and amenity it
 * names must be of the conversion, and none of the conversion may be left without a place: what the
 * plan does not name would be lost without anybody having seen it. A feature is the exception: the
 * preview lists the ones that are not added.
 *
 * With a target that already is a complex or hotel, only the origins are distributed: anything of the
 * target the plan names is unknown to it. An origin that joins a group of the target takes the
 * amenities of that group, so its own are not asked for either.
 *
 * @param input.plan - The plan, already validated by its schema
 * @param input.source - What was read of the conversion
 * @returns The problems, in a stable order. Empty when the plan fits
 */
export function findConversionPlanProblems({
    plan,
    source
}: {
    readonly plan: ConversionPlan;
    readonly source: ConversionSource;
}): readonly ConversionPlanProblem[] {
    const target = existingTargetOf(source);
    const listings = source.listings.filter(({ id }) => id !== target?.id);
    const listingIds = new Set(listings.map(({ id }) => id));
    const withUnit = new Set(plan.units.flatMap(({ sourceListingId }) => sourceListingId ?? []));
    const photos = listings.flatMap((listing) => listing.photos);
    const photoIds = new Set(photos.map(({ id }) => id));
    const existingGroups = target?.groups ?? [];
    const existingUnits = target?.units ?? [];
    const existingGroupIds = new Set(existingGroups.map(({ id }) => id));
    const joining = new Set(
        plan.units
            .filter(({ groupId }) => existingGroupIds.has(groupId))
            .map(({ sourceListingId }) => sourceListingId as string | null)
    );
    const ownAmenities = new Set(target?.amenityIds);
    const amenityIds = new Set(
        listings
            .filter(({ id }) => !joining.has(id))
            .flatMap((listing) => listing.amenityIds)
            .filter((id) => !ownAmenities.has(id))
    );
    const existingNames = new Set(existingUnits.map(({ name }) => comparableName(name)));
    const archived = new Set(
        photos.filter(({ state }) => state === 'archived').map(({ id }) => id)
    );

    const problems: readonly ConversionPlanProblem[] = [
        {
            reason: 'TOO_MANY_GROUPS',
            ids: plan.groups
                .slice(Math.max(0, MAX_UNIT_GROUPS_PER_LISTING - existingGroups.length))
                .map(({ id }) => id)
        },
        {
            reason: 'TOO_MANY_UNITS',
            ids: plan.units
                .slice(Math.max(0, MAX_UNITS_PER_LISTING - existingUnits.length))
                .map(({ id }) => id)
        },
        {
            reason: 'UNKNOWN_LISTING',
            ids: missingFrom(
                [
                    ...(target ? [] : Object.values(plan.texts)),
                    ...plan.groups.map(({ sourceListingId }) => sourceListingId),
                    ...withUnit,
                    // The address of the target may be verified too: it is only compared.
                    ...plan.verifiedAddresses
                        .map(({ listingId }) => listingId)
                        .filter((id) => id !== target?.id),
                    ...plan.priceCorrections.map(({ listingId }) => listingId)
                ],
                listingIds
            )
        },
        { reason: 'LISTING_WITHOUT_UNIT', ids: missingFrom(listingIds, withUnit) },
        {
            reason: 'UNKNOWN_PHOTO',
            ids: missingFrom(
                plan.photos.map(({ photoId }) => photoId),
                photoIds
            )
        },
        {
            reason: 'PHOTO_WITHOUT_DESTINATION',
            ids: missingFrom(photoIds, new Set(plan.photos.map(({ photoId }) => photoId)))
        },
        {
            // An archived photo may be over a cap: restoring it is another operation.
            reason: 'PHOTO_ALREADY_ARCHIVED',
            ids: plan.photos
                .filter(
                    ({ photoId, destination }) =>
                        archived.has(photoId) && destination !== 'ARCHIVED'
                )
                .map(({ photoId }) => photoId)
        },
        {
            // The same rule as choosing a cover anywhere else. A plan may have none.
            reason: 'COVER_NOT_APPROVED',
            ids: photos
                .filter(({ id, isApproved }) => id === plan.coverPhotoId && !isApproved)
                .map(({ id }) => id)
        },
        {
            reason: 'UNKNOWN_AMENITY',
            ids: missingFrom(
                plan.amenities.map(({ amenityId }) => amenityId),
                amenityIds
            )
        },
        {
            reason: 'AMENITY_WITHOUT_SCOPE',
            ids: missingFrom(amenityIds, new Set(plan.amenities.map(({ amenityId }) => amenityId)))
        },
        {
            reason: 'UNKNOWN_FEATURE',
            ids: missingFrom(
                plan.addedFeatureIds,
                new Set(source.listings.flatMap((listing) => listing.featureIds))
            )
        },
        {
            reason: 'UNKNOWN_GROUP',
            ids: missingFrom(plan.existingGroupIds ?? [], existingGroupIds)
        },
        {
            reason: 'REPEATED_UNIT_NAME',
            ids: plan.units
                .filter(({ name }) => existingNames.has(comparableName(name)))
                .map(({ id }) => id)
        },
        ...(target ? existingTargetProblems(plan, target) : [])
    ];
    return problems.filter(({ ids }) => ids.length > 0);
}
