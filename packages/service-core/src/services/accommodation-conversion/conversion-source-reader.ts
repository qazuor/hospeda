/**
 * The only database reads of the plan of a conversion (HOS-55, U13.6). The proposal, the preview
 * and the fingerprint are pure functions of what this module answers.
 *
 * @module services/accommodation-conversion/conversion-source-reader
 */
import {
    accommodationCalendarSync,
    accommodationCommonAreas,
    accommodationConversionModel,
    accommodationFaqs,
    accommodationMediaModel,
    accommodationReviews,
    accommodations,
    accommodationUnitGroupModel,
    accommodationUnitModel,
    addonInstances,
    addonVersions,
    and,
    count,
    type DrizzleClient,
    eq,
    inArray,
    isNotNull,
    isNull,
    listingLocationModel,
    rAccommodationAmenity,
    rAccommodationFeature,
    type SelectAccommodationConversion,
    type SelectAccommodationUnit,
    type SelectAccommodationUnitGroup,
    sql
} from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { readPhotoUnitGroupId } from '../accommodation-unit/photo-owner';
import { isApprovedPhoto } from '../media/validate-cover-candidate';
import { type ConversionCounts, readConversionCounts } from './conversion-counts-reader';

/** A row the plan distributes: its id and when it last changed. */
export interface ConversionRow {
    readonly id: string;
    readonly updatedAt: Date;
}

/** A photo of a listing, not deleted. */
export interface ConversionPhoto extends ConversionRow {
    readonly state: 'visible' | 'archived';
    readonly isFeatured: boolean;
    /** The owner sent it to replace the cover, and it waits for a review. */
    readonly isCoverProposal: boolean;
    /** Only an approved photo can be chosen as the cover, or counts as one to show the listing. */
    readonly isApproved: boolean;
    readonly sortOrder: number;
    /** Its group, or `null` in the general gallery. */
    readonly unitGroupId: string | null;
}

/** A group a target already has. Nothing of it changes; the preview shows it. */
export type ConversionExistingGroup = ConversionRow &
    Pick<
        SelectAccommodationUnitGroup,
        | 'name'
        | 'priceMinor'
        | 'currency'
        | 'capacity'
        | 'bedrooms'
        | 'bathrooms'
        | 'beds'
        | 'sortOrder'
    >;

/** A unit a target already has. */
export type ConversionExistingUnit = ConversionRow &
    Pick<SelectAccommodationUnit, 'name' | 'status' | 'outOfService' | 'unitGroupId' | 'sortOrder'>;

/**
 * The columns of `accommodations` the plan uses. A function, because the package is imported by
 * suites that mock `@repo/db`: its tables are only read on use.
 */
const listingColumns = () =>
    ({
        id: accommodations.id,
        ownerId: accommodations.ownerId,
        publicationStatus: accommodations.publicationStatus,
        deletedAt: accommodations.deletedAt,
        createdAt: accommodations.createdAt,
        family: accommodations.family,
        unitNoun: accommodations.unitNoun,
        type: accommodations.type,
        slug: accommodations.slug,
        name: accommodations.name,
        summary: accommodations.summary,
        description: accommodations.description,
        richDescription: accommodations.richDescription,
        price: accommodations.price,
        extraInfo: accommodations.extraInfo,
        policies: accommodations.policies,
        destinationId: accommodations.destinationId,
        location: accommodations.location
    }) as const;

type ListingColumns = Pick<
    typeof accommodations.$inferSelect,
    keyof ReturnType<typeof listingColumns>
>;

/** One listing of a conversion, with everything the plan needs of it. */
export interface ConversionListing extends ListingColumns {
    /**
     * When it was published for the first time. A published listing with no recorded publication
     * was there before the record existed, so its creation is used. `null` if never published.
     */
    readonly firstPublishedAt: Date | null;
    readonly photos: readonly ConversionPhoto[];
    readonly faqs: readonly ConversionRow[];
    readonly amenityIds: readonly string[];
    readonly featureIds: readonly string[];
    /** Its live groups and units, in their order. Only a complex or hotel has them. */
    readonly groups: readonly ConversionExistingGroup[];
    readonly units: readonly ConversionExistingUnit[];
    readonly areas: readonly ConversionRow[];
    readonly counts: ConversionCounts;
    /** Whether an add-on of the listing itself is active or waiting for its authorization. */
    readonly hasPaidAddon: boolean;
}

/** Everything read for one conversion. */
export interface ConversionSource {
    readonly targetId: string;
    /** The owner the conversion was opened for. */
    readonly ownerId: string;
    /** The target and the origins, in no particular order. */
    readonly listings: readonly ConversionListing[];
    /** Reviews that repeat an author among the listings: only the latest of each stays. */
    readonly repeatedReviews: number;
    /**
     * The listings of a merge with an active calendar that is connected twice among them. One
     * calendar feeds one unit. A calendar whose address was never read cannot be compared.
     */
    readonly repeatedCalendars: readonly string[];
    /**
     * Whether another listing of the owner, not of the conversion, is published at the address of a
     * target that was taken down for lack of coverage: it cannot be shown again.
     */
    readonly isTargetAddressTaken: boolean;
}

/**
 * The target, when it already is a complex or hotel. Then nothing it has changes, and only the
 * origins are distributed.
 *
 * @param source - What was read
 */
export function existingTargetOf({
    listings,
    targetId
}: Pick<ConversionSource, 'listings' | 'targetId'>): ConversionListing | null {
    const target = listings.find(({ id }) => id === targetId);
    return target && target.family !== 'SINGLE' ? target : null;
}

/**
 * Whether the owner has the listing published. One the system took down for lack of coverage
 * counts: the owner never unpublished it, and it comes back by itself with the coverage.
 *
 * @param listing - The listing
 */
export function isPublishedByOwner({
    publicationStatus
}: Pick<ConversionListing, 'publicationStatus'>): boolean {
    return (
        publicationStatus === PublicationStatusEnum.PUBLISHED ||
        publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
    );
}

/** Groups rows by listing. */
function byListing<T extends { readonly accommodationId: string }>(
    rows: readonly T[]
): (listingId: string) => T[] {
    return (listingId) => rows.filter(({ accommodationId }) => accommodationId === listingId);
}

/** Reads the first publication of each listing, by anybody. */
async function readFirstPublications(
    tx: DrizzleClient,
    ids: readonly string[]
): Promise<ReadonlyMap<string, Date>> {
    const result = await tx.execute(sql`
        SELECT entity_id AS id, min(occurred_at) AS at
        FROM domain_event
        WHERE entity_type = 'accommodation'
          AND entity_id = ANY(${sql.param([...ids])}::text[])
          AND event_type = 'listing.status_changed'
          AND changes @> '[{"field":"publicationStatus","new":"PUBLISHED"}]'::jsonb
        GROUP BY entity_id`);
    return new Map(
        result.rows.map(({ id, at }) => [
            String(id),
            at instanceof Date ? at : new Date(String(at))
        ])
    );
}

/** Reads which listings have a live add-on of their own. `target_id` has no foreign key. */
async function readPaidAddons(tx: DrizzleClient, ids: string[]): Promise<ReadonlySet<string>> {
    const rows = await tx
        .select({ id: addonInstances.targetId })
        .from(addonInstances)
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .where(
            and(
                inArray(addonInstances.targetId, ids),
                inArray(addonInstances.status, ['ACTIVE', 'PENDING_AUTHORIZATION']),
                eq(addonVersions.scopeType, 'LISTING')
            )
        );
    return new Set(rows.flatMap(({ id }) => id ?? []));
}

/** Finds the listings of a merge that read one same calendar. The digests never leave here. */
async function readRepeatedCalendars(tx: DrizzleClient, ids: string[]): Promise<string[]> {
    if (ids.length < 2) return [];
    const rows = await tx
        .select({
            listingId: accommodationCalendarSync.accommodationId,
            feedDigest: accommodationCalendarSync.feedDigest
        })
        .from(accommodationCalendarSync)
        .where(
            and(
                inArray(accommodationCalendarSync.accommodationId, ids),
                eq(accommodationCalendarSync.isActive, true),
                isNotNull(accommodationCalendarSync.feedDigest),
                isNull(accommodationCalendarSync.remoteDeletionPendingAt)
            )
        );
    const isRepeated = (feedDigest: string | null) =>
        rows.filter((row) => row.feedDigest === feedDigest).length > 1;
    return rows.flatMap(({ listingId, feedDigest }) => (isRepeated(feedDigest) ? listingId : []));
}

/** Whether a listing outside the conversion is published at the address of the target. */
async function readIsAddressTaken(
    tx: DrizzleClient,
    targetId: string,
    ids: readonly string[]
): Promise<boolean> {
    const vertical = VerticalEnum.ACCOMMODATION;
    const target = await listingLocationModel.getState({ vertical, id: targetId, tx });
    if (target?.publicationStatus !== PublicationStatusEnum.UNPUBLISHED_BY_BILLING) return false;
    if (!target.locationKey || target.hasException) return false;
    const occupant = await listingLocationModel.findOwnOccupant({
        vertical,
        locationKey: target.locationKey,
        ownerId: target.ownerId,
        excludeId: targetId,
        alsoExcludeIds: ids,
        tx
    });
    return occupant !== null;
}

/**
 * Reads the listings of a conversion and what hangs from them. It only reads.
 *
 * It runs several queries, so the caller must give it a transaction in which nothing can change
 * between them: one with `REPEATABLE READ`, or one that holds the locks of the listings.
 *
 * @param input.conversion - The conversion
 * @param input.tx - The transaction
 */
export async function readConversionSource({
    conversion,
    tx
}: {
    readonly conversion: Pick<
        SelectAccommodationConversion,
        'id' | 'ownerId' | 'targetAccommodationId'
    >;
    readonly tx: DrizzleClient;
}): Promise<ConversionSource> {
    const participants = await accommodationConversionModel.listSources(conversion.id, tx);
    const ids = participants.map(({ accommodationId }) => accommodationId);

    const listings = await tx
        .select(listingColumns())
        .from(accommodations)
        .where(inArray(accommodations.id, ids));
    const photos = await accommodationMediaModel.findByAccommodations({
        accommodationIds: ids,
        owner: 'all',
        tx
    });
    const faqs = await tx
        .select({
            id: accommodationFaqs.id,
            accommodationId: accommodationFaqs.accommodationId,
            updatedAt: accommodationFaqs.updatedAt
        })
        .from(accommodationFaqs)
        .where(
            and(
                inArray(accommodationFaqs.accommodationId, ids),
                isNull(accommodationFaqs.deletedAt)
            )
        );
    const amenities = await tx
        .select({
            accommodationId: rAccommodationAmenity.accommodationId,
            amenityId: rAccommodationAmenity.amenityId
        })
        .from(rAccommodationAmenity)
        .where(inArray(rAccommodationAmenity.accommodationId, ids));

    const features = await tx
        .select({
            accommodationId: rAccommodationFeature.accommodationId,
            featureId: rAccommodationFeature.featureId
        })
        .from(rAccommodationFeature)
        .where(inArray(rAccommodationFeature.accommodationId, ids));

    // Only a target that already was a complex or hotel has rows in these three.
    const { targetAccommodationId: targetId } = conversion;
    const ofTarget = { accommodationId: targetId, tx };
    const groups = await accommodationUnitGroupModel.findByAccommodation(ofTarget);
    const units = await accommodationUnitModel.findByAccommodation(ofTarget);
    const areas = await tx
        .select({
            id: accommodationCommonAreas.id,
            accommodationId: accommodationCommonAreas.accommodationId,
            updatedAt: accommodationCommonAreas.updatedAt
        })
        .from(accommodationCommonAreas)
        .where(
            and(
                eq(accommodationCommonAreas.accommodationId, targetId),
                isNull(accommodationCommonAreas.deletedAt)
            )
        );

    const [authors] = await tx
        .select({
            total: count(),
            different: sql<number>`count(distinct ${accommodationReviews.userId})::int`
        })
        .from(accommodationReviews)
        .where(
            and(
                inArray(accommodationReviews.accommodationId, ids),
                isNull(accommodationReviews.deletedAt)
            )
        );
    const firstPublications = await readFirstPublications(tx, ids);
    const countsOf = await readConversionCounts(tx, ids);
    const paidAddons = await readPaidAddons(tx, ids);
    const repeatedCalendars = await readRepeatedCalendars(tx, ids);
    const isTargetAddressTaken = await readIsAddressTaken(tx, targetId, ids);

    const faqsOf = byListing(faqs);
    const amenitiesOf = byListing(amenities);
    const featuresOf = byListing(features);
    const groupsOf = byListing(groups);
    const unitsOf = byListing(units);
    const areasOf = byListing(areas);
    return {
        targetId,
        ownerId: conversion.ownerId,
        repeatedReviews: (authors?.total ?? 0) - (authors?.different ?? 0),
        repeatedCalendars,
        isTargetAddressTaken,
        listings: listings.map((listing) => ({
            ...listing,
            firstPublishedAt:
                firstPublications.get(listing.id) ??
                (isPublishedByOwner(listing) ? listing.createdAt : null),
            photos: (photos.get(listing.id) ?? []).map((photo) => ({
                id: photo.id,
                updatedAt: photo.updatedAt,
                state: photo.state,
                isFeatured: photo.isFeatured,
                isCoverProposal: photo.isCoverProposal ?? false,
                isApproved: isApprovedPhoto(photo),
                sortOrder: photo.sortOrder,
                unitGroupId: readPhotoUnitGroupId({ photo })
            })),
            faqs: faqsOf(listing.id),
            amenityIds: amenitiesOf(listing.id).map(({ amenityId }) => amenityId),
            featureIds: featuresOf(listing.id).map(({ featureId }) => featureId),
            groups: groupsOf(listing.id),
            units: unitsOf(listing.id),
            areas: areasOf(listing.id),
            counts: countsOf(listing.id),
            hasPaidAddon: paidAddons.has(listing.id)
        }))
    };
}

/**
 * Counts the units that already use the cap of the family in the other listings of the owner.
 *
 * @param input.conversion - The conversion; its target is left out
 * @param input.family - The family the plan chooses
 * @param input.tx - The transaction
 */
export function countUnitsInUse({
    conversion,
    family,
    tx
}: {
    readonly conversion: Pick<SelectAccommodationConversion, 'ownerId' | 'targetAccommodationId'>;
    readonly family: SelectAccommodationConversion['targetFamily'];
    readonly tx: DrizzleClient;
}): Promise<number> {
    return accommodationUnitModel.countUsingCap({
        ownerId: conversion.ownerId,
        family,
        exceptAccommodationId: conversion.targetAccommodationId,
        tx
    });
}
