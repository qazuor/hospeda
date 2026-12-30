/**
 * What a conversion will do, for the admin and the owner to see before anything happens (HOS-55,
 * U13.6, docs/06 section 5). Pure: it writes nothing.
 *
 * @module services/accommodation-conversion/conversion-preview
 */
import {
    type ConversionPlan,
    type ConversionPlanGroup,
    UNLIMITED_LIMIT_VALUE,
    type UnitStatus
} from '@repo/schemas';
import { computeUnitDerivedFields } from '../accommodation-unit/unit-derived-fields';
import type { UnitGroupMissing } from '../accommodation-unit/unit-readiness';
import {
    type ConversionImpediment,
    effectivePlanGroups,
    findConversionImpediments,
    findIncompletePlanGroups
} from './conversion-impediments';
import {
    type ConversionListing,
    type ConversionSource,
    existingTargetOf,
    isPublishedByOwner
} from './conversion-source-reader';
import { type ConversionPhotoCaps, finalCoverId, placeConversionPhotos } from './photo-placement';
import { settleConversionUnits } from './settle-units';

/** What the origins of a merge have and the resulting listing does not take (docs/06 section 6). */
export const CONVERSION_LOST_ITEMS = [
    'TEXTS',
    'SEO',
    'VIDEOS',
    'CONTACT',
    'SOCIAL_NETWORKS',
    'POLICIES',
    'PROMOTIONS',
    'STATS',
    'LOCATION_EXCEPTIONS',
    'PREVIEW_LINKS',
    'FIX_REQUESTS'
] as const;

/** One member of {@link CONVERSION_LOST_ITEMS}. */
export type ConversionLostItem = (typeof CONVERSION_LOST_ITEMS)[number];

/** Something the admin and the owner should know, and that does not stop the conversion. */
export type ConversionNotice =
    | {
          /** The owner sees the address the admin verified and why, before accepting. */
          readonly code: 'ADDRESS_CORRECTED';
          readonly listingId: string;
          readonly street: string;
          readonly number: string;
          readonly destinationId: string;
          readonly reason: string;
      }
    | { readonly code: 'PRICE_CORRECTED'; readonly listingId: string }
    | {
          readonly code: 'PHOTOS_ARCHIVED' | 'REPEATED_REVIEWS' | 'PROMOTIONS_ENDING';
          readonly count: number;
      }
    | {
          readonly code: 'GROUP_INCOMPLETE';
          readonly groupId: string;
          readonly missing: readonly UnitGroupMissing[];
      }
    | {
          /**
           * Today's plan covers no unit, so nobody knows yet how many photos fit in each group: the
           * plan the owner contracts says it, and what does not fit is archived when it is applied.
           */
          readonly code: 'GROUP_PHOTOS_DEPEND_ON_PLAN';
          readonly groups: readonly { readonly groupId: string; readonly photos: number }[];
      }
    | { readonly code: 'NO_COVER' };

/** A unit of the preview, with the status it would get today. */
export interface ConversionPreviewUnit {
    readonly id: string;
    readonly groupId: string;
    readonly name: string;
    readonly status: UnitStatus;
}

/** A group of the preview. */
export interface ConversionPreviewGroup
    extends Pick<ConversionPlanGroup, 'id' | 'name' | 'priceMinor' | 'currency' | 'capacity'> {
    readonly unitCount: number;
}

/** The preview of a conversion, in the blocks of docs/06 section 5. */
export interface ConversionPreview {
    readonly stays: {
        readonly listingId: string;
        readonly slug: string;
        readonly name: string;
        readonly summary: string;
        readonly description: string;
        readonly family: ConversionPlan['family'];
        readonly type: ConversionPlan['type'];
        readonly unitNoun: ConversionPlan['unitNoun'];
        readonly coverPhotoId: string | null;
        /**
         * The "Desde" price, in units of the currency: the lowest among the units that end up
         * published. When none does, the lowest among the groups with every value, so the owner
         * still sees one. `null` when no group has them.
         */
        readonly priceFrom: { readonly price: number; readonly currency: string } | null;
        readonly groups: readonly ConversionPreviewGroup[];
    };
    /**
     * Rows of the origins that pass to the listing that stays. `calendars` and `calendarExports`
     * include the ones of a common target, which pass to its unit.
     */
    readonly moves: {
        readonly reviews: number;
        readonly conversations: number;
        readonly photos: number;
        readonly favorites: number;
        readonly calendars: number;
        readonly calendarExports: number;
    };
    readonly lost: {
        /** The listings that disappear. Their addresses redirect to the one that stays. */
        readonly listings: readonly {
            readonly id: string;
            readonly name: string;
            readonly slug: string;
        }[];
        readonly items: readonly ConversionLostItem[];
        /** Features of the origins that the target does not have and the plan does not add. */
        readonly featureIds: readonly string[];
        /**
         * Amenities of the origins that the result has nowhere: an origin that joins a group the
         * target has takes the ones of that group.
         */
        readonly amenityIds: readonly string[];
    };
    readonly plan: {
        /** The cap of units of the family. `null` means unlimited. */
        readonly maxUnits: number | null;
        /** Units that already use that cap: of other listings, and the ones the target has. */
        readonly unitsInUse: number;
        /** Whether the owner has some listing published and the plan covers no unit at all. */
        readonly planRequired: boolean;
        /** The new units. The ones a target already has do not change. */
        readonly units: readonly ConversionPreviewUnit[];
        /** Ids of the units that would be stored, in the order they would come back. */
        readonly storedUnitIds: readonly string[];
    };
    readonly notices: readonly ConversionNotice[];
    /** What stops the conversion. Empty when it can be sent. */
    readonly impediments: readonly ConversionImpediment[];
}

/** Input of {@link buildConversionPreview}. */
export interface BuildConversionPreviewInput {
    readonly source: ConversionSource;
    /** A plan that fits the source. */
    readonly plan: ConversionPlan;
    /** The cap of units of the family in the plan the owner has today. */
    readonly maxUnits: number;
    /** Units of the owner's other listings that already use it. */
    readonly unitsInUse: number;
    /** The photo caps of the owner's plan, for a merge: what is over them is archived. */
    readonly photoCaps?: ConversionPhotoCaps;
}

/**
 * Works out the preview of a plan.
 *
 * @param input - {@link BuildConversionPreviewInput}
 */
export function buildConversionPreview(input: BuildConversionPreviewInput): ConversionPreview {
    const { source, plan, maxUnits, unitsInUse, photoCaps } = input;
    const listingOf = (id: string): ConversionListing => {
        const listing = source.listings.find((candidate) => candidate.id === id);
        if (!listing) throw new Error(`Listing ${id} is not of the conversion`);
        return listing;
    };
    const target = listingOf(source.targetId);
    const origins = source.listings
        .filter(({ id }) => id !== target.id)
        .sort((a, b) => (a.id < b.id ? -1 : 1));

    const existing = existingTargetOf(source);
    const missing = findIncompletePlanGroups({ source, plan });
    const { statusOf, storedUnitIds, isShown } = settleConversionUnits(input);
    const units = plan.units.map(({ id, groupId, name }) => ({
        id,
        groupId,
        name,
        status: statusOf(id)
    }));
    const groups = [...(existing?.groups ?? []), ...effectivePlanGroups(plan)].map((group) => ({
        ...group,
        deletedAt: null,
        units: [
            ...(existing?.units ?? []).filter(({ unitGroupId }) => unitGroupId === group.id),
            ...units
                .filter(({ groupId }) => groupId === group.id)
                .map(({ status }) => ({ status, outOfService: false }))
        ].map(({ status, outOfService }) => ({ status, outOfService, deletedAt: null }))
    }));
    const { price: priceFrom } = computeUnitDerivedFields({ isPublished: isShown, groups });

    const coverPhotoId = finalCoverId({ source, plan });
    const placements = placeConversionPhotos({ source, plan, caps: photoCaps });
    const photosArchived = placements.filter(
        ({ photo, isArchived }) => isArchived && photo.state === 'visible'
    ).length;
    const groupPhotos = plan.groups
        .map(({ id }) => ({
            groupId: id,
            photos: placements.filter(
                ({ unitGroupId, isArchived }) => unitGroupId === id && !isArchived
            ).length
        }))
        .filter(({ photos }) => photos > 0);
    const sum = (
        listings: readonly ConversionListing[],
        key: keyof ConversionListing['counts']
    ): number => listings.reduce((total, { counts }) => total + counts[key], 0);
    const promotionsEnding = sum(origins, 'promotions');
    const kept = new Set([...target.featureIds, ...plan.addedFeatureIds]);
    const lostFeatures = new Set(
        origins.flatMap(({ featureIds }) => featureIds).filter((id) => !kept.has(id))
    );
    const keptAmenities = new Set<string>([
        ...target.amenityIds,
        ...plan.amenities.map(({ amenityId }) => amenityId)
    ]);
    const lostAmenities = new Set(
        origins.flatMap(({ amenityIds }) => amenityIds).filter((id) => !keptAmenities.has(id))
    );

    const notices: readonly ConversionNotice[] = [
        ...plan.verifiedAddresses.map((address) => ({
            code: 'ADDRESS_CORRECTED' as const,
            ...address
        })),
        ...plan.priceCorrections.map(({ listingId }) => ({
            code: 'PRICE_CORRECTED' as const,
            listingId
        })),
        ...[
            { code: 'PHOTOS_ARCHIVED' as const, count: photosArchived },
            { code: 'REPEATED_REVIEWS' as const, count: source.repeatedReviews },
            { code: 'PROMOTIONS_ENDING' as const, count: promotionsEnding }
        ].filter(({ count }) => count > 0),
        ...(photoCaps?.unitGroup === 0 && groupPhotos.length > 0
            ? [{ code: 'GROUP_PHOTOS_DEPEND_ON_PLAN' as const, groups: groupPhotos }]
            : []),
        ...[...missing].map(([groupId, keys]) => ({
            code: 'GROUP_INCOMPLETE' as const,
            groupId,
            missing: keys
        })),
        ...(coverPhotoId === null ? [{ code: 'NO_COVER' as const }] : [])
    ];

    return {
        stays: {
            listingId: target.id,
            slug: target.slug,
            name: listingOf(plan.texts.name).name,
            summary: listingOf(plan.texts.summary).summary,
            description: listingOf(plan.texts.description).description,
            family: plan.family,
            type: plan.type,
            unitNoun: plan.unitNoun,
            coverPhotoId,
            priceFrom,
            groups: groups.map((group) => ({
                id: group.id,
                name: group.name,
                priceMinor: group.priceMinor,
                currency: group.currency as ConversionPlanGroup['currency'],
                capacity: group.capacity,
                unitCount: group.units.length
            }))
        },
        moves: {
            reviews: sum(origins, 'reviews'),
            conversations: sum(origins, 'conversations'),
            photos: origins.reduce((total, { photos }) => total + photos.length, 0),
            favorites: sum(origins, 'favorites'),
            calendars: sum(existing ? origins : source.listings, 'calendars'),
            calendarExports: sum(existing ? origins : source.listings, 'calendarExports')
        },
        lost: {
            listings: origins.map(({ id, name, slug }) => ({ id, name, slug })),
            // A `CONVERT` has no origins: everything of the listing stays where it is.
            items: origins.length > 0 ? CONVERSION_LOST_ITEMS : [],
            featureIds: [...lostFeatures].sort(),
            amenityIds: [...lostAmenities].sort()
        },
        plan: {
            maxUnits: maxUnits === UNLIMITED_LIMIT_VALUE ? null : maxUnits,
            unitsInUse:
                unitsInUse +
                (existing?.units ?? []).filter(({ status }) => status === 'PUBLISHED').length,
            planRequired: maxUnits < 1 && source.listings.some(isPublishedByOwner),
            units,
            storedUnitIds
        },
        notices,
        impediments: findConversionImpediments({ source, plan })
    };
}
