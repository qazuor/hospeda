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
import type { ConversionSource } from './conversion-source-reader';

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
        | 'UNKNOWN_AMENITY'
        | 'AMENITY_WITHOUT_SCOPE'
        | 'UNKNOWN_FEATURE';
    readonly ids: readonly string[];
}

/** The different values of `items` that are not in `known`. */
const missingFrom = (items: Iterable<string>, known: ReadonlySet<string>): string[] =>
    [...new Set(items)].filter((id) => !known.has(id));

/**
 * Lists every way in which a plan does not fit its conversion. Each listing, photo and amenity it
 * names must be of the conversion, and none of the conversion may be left without a place: what the
 * plan does not name would be lost without anybody having seen it. A feature is the exception: the
 * preview lists the ones that are not added.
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
    const listingIds = new Set(source.listings.map(({ id }) => id));
    const withUnit = new Set(plan.units.flatMap(({ sourceListingId }) => sourceListingId ?? []));
    const photos = source.listings.flatMap((listing) => listing.photos);
    const photoIds = new Set(photos.map(({ id }) => id));
    const amenityIds = new Set(source.listings.flatMap((listing) => listing.amenityIds));
    const archived = new Set(
        photos.filter(({ state }) => state === 'archived').map(({ id }) => id)
    );

    const problems: readonly ConversionPlanProblem[] = [
        {
            reason: 'TOO_MANY_GROUPS',
            ids: plan.groups.slice(MAX_UNIT_GROUPS_PER_LISTING).map(({ id }) => id)
        },
        {
            reason: 'TOO_MANY_UNITS',
            ids: plan.units.slice(MAX_UNITS_PER_LISTING).map(({ id }) => id)
        },
        {
            reason: 'UNKNOWN_LISTING',
            ids: missingFrom(
                [
                    ...Object.values(plan.texts),
                    ...plan.groups.map(({ sourceListingId }) => sourceListingId),
                    ...withUnit,
                    ...plan.verifiedAddresses.map(({ listingId }) => listingId),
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
        }
    ];
    return problems.filter(({ ids }) => ids.length > 0);
}
