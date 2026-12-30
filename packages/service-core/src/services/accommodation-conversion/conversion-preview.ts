/**
 * What a conversion will do, for the admin and the owner to see before anything happens (HOS-55,
 * U13.6, docs/06 section 5). Pure: it writes nothing.
 *
 * @module services/accommodation-conversion/conversion-preview
 */
import {
    type ConversionPlan,
    type ConversionPlanGroup,
    PublicationStatusEnum,
    UNLIMITED_LIMIT_VALUE,
    type UnitStatus
} from '@repo/schemas';
import { allocateUnitSlots } from '@repo/verticals';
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
    isPublishedByOwner
} from './conversion-source-reader';
import { type ConversionPhotoCaps, placeConversionPhotos } from './photo-placement';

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
     * include the ones of the target, which pass to its unit.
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
    };
    readonly plan: {
        /** The cap of units of the family. `null` means unlimited. */
        readonly maxUnits: number | null;
        /** Units of other listings that already use that cap. */
        readonly unitsInUse: number;
        /** Whether the owner has some listing published and the plan covers no unit at all. */
        readonly planRequired: boolean;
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
 * Decides the status of each unit. Only the one of a listing the owner has published, with a
 * complete group, is published, and only while it fits: the rest of those are stored, in the order
 * the publication uses. Every other unit is a draft.
 *
 * A listing the system took down for lack of coverage is not visible today, so its unit competes as
 * a stored one: however old, it never takes the place of the unit of a visible listing.
 */
function settleUnits(input: BuildConversionPreviewInput, incomplete: ReadonlySet<string>) {
    const { source, plan, maxUnits, unitsInUse } = input;
    const listings = new Map(source.listings.map((listing) => [listing.id, listing]));
    const candidates = plan.units.flatMap(({ id, groupId, sourceListingId }) => {
        const listing = sourceListingId === null ? undefined : listings.get(sourceListingId);
        return listing && isPublishedByOwner(listing) && !incomplete.has(groupId)
            ? [
                  {
                      id,
                      status:
                          listing.publicationStatus === PublicationStatusEnum.PUBLISHED
                              ? ('PUBLISHED' as const)
                              : ('STORED' as const),
                      firstPublishedAt: listing.firstPublishedAt
                  }
              ]
            : [];
    });
    const { published, stored } = allocateUnitSlots({
        units: candidates,
        slots: maxUnits === UNLIMITED_LIMIT_VALUE ? candidates.length : maxUnits - unitsInUse
    });
    const publishedIds = new Set(published.map(({ id }) => id));
    const storedUnitIds = stored.map(({ id }) => id);
    const statusOf = (id: string): UnitStatus =>
        publishedIds.has(id) ? 'PUBLISHED' : storedUnitIds.includes(id) ? 'STORED' : 'DRAFT';
    return {
        storedUnitIds,
        units: plan.units.map(({ id, groupId, name }) => ({
            id,
            groupId,
            name,
            status: statusOf(id)
        }))
    };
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

    const groups = effectivePlanGroups(plan);
    const missing = findIncompletePlanGroups(plan);
    const incomplete = new Set(missing.keys());
    const { units, storedUnitIds } = settleUnits(input, incomplete);

    const unitsOf = (groupId: string) => units.filter((unit) => unit.groupId === groupId);
    const { price: priceFrom } = computeUnitDerivedFields({
        // By the outcome, not by the target today: a stored unit must not set a visible price.
        isPublished: units.some(({ status }) => status === 'PUBLISHED'),
        groups: groups.map((group) => ({
            ...group,
            deletedAt: null,
            units: unitsOf(group.id).map(({ status }) => ({
                status,
                outOfService: false,
                deletedAt: null
            }))
        }))
    });

    const placements = placeConversionPhotos({ source, plan, caps: photoCaps });
    const photosArchived = placements.filter(
        ({ photo, isArchived }) => isArchived && photo.state === 'visible'
    ).length;
    const groupPhotos = groups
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
        ...plan.groups
            .filter(({ id }) => incomplete.has(id))
            .map(({ id }) => ({
                code: 'GROUP_INCOMPLETE' as const,
                groupId: id,
                missing: missing.get(id) ?? []
            })),
        ...(plan.coverPhotoId === null ? [{ code: 'NO_COVER' as const }] : [])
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
            coverPhotoId: plan.coverPhotoId,
            priceFrom,
            groups: groups.map(({ id, name, priceMinor, currency, capacity }) => ({
                id,
                name,
                priceMinor,
                currency,
                capacity,
                unitCount: unitsOf(id).length
            }))
        },
        moves: {
            reviews: sum(origins, 'reviews'),
            conversations: sum(origins, 'conversations'),
            photos: origins.reduce((total, { photos }) => total + photos.length, 0),
            favorites: sum(origins, 'favorites'),
            calendars: sum(source.listings, 'calendars'),
            calendarExports: sum(source.listings, 'calendarExports')
        },
        lost: {
            listings: origins.map(({ id, name, slug }) => ({ id, name, slug })),
            // A `CONVERT` has no origins: everything of the listing stays where it is.
            items: origins.length > 0 ? CONVERSION_LOST_ITEMS : [],
            featureIds: [...lostFeatures].sort()
        },
        plan: {
            maxUnits: maxUnits === UNLIMITED_LIMIT_VALUE ? null : maxUnits,
            unitsInUse,
            planRequired: maxUnits < 1 && source.listings.some(isPublishedByOwner),
            units,
            storedUnitIds
        },
        notices,
        impediments: findConversionImpediments({ source, plan })
    };
}
