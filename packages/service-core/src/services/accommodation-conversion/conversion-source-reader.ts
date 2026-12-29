/**
 * The only database reads of the plan of a conversion (HOS-55, U13.6). The proposal, the preview
 * and the fingerprint are pure functions of what this module answers.
 *
 * @module services/accommodation-conversion/conversion-source-reader
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationCommonAreas,
    accommodationConversionModel,
    accommodationFaqs,
    accommodationMediaModel,
    accommodationReviews,
    accommodations,
    accommodationUnitGroups,
    accommodationUnitModel,
    accommodationUnits,
    addonInstances,
    addonVersions,
    and,
    conversations,
    count,
    type DrizzleClient,
    eq,
    inArray,
    isNotNull,
    isNull,
    ownerPromotions,
    rAccommodationAmenity,
    rAccommodationFeature,
    type SelectAccommodationConversion,
    sql,
    userBookmarks
} from '@repo/db';
import { EntityTypeEnum, PublicationStatusEnum } from '@repo/schemas';

/** A row the plan distributes: its id and when it last changed. */
export interface ConversionRow {
    readonly id: string;
    readonly updatedAt: Date;
}

/** A photo of a listing, not deleted. */
export interface ConversionPhoto extends ConversionRow {
    readonly state: 'visible' | 'archived';
    readonly isFeatured: boolean;
    readonly sortOrder: number;
}

/** How many live rows of each kind hang from a listing. None is part of the fingerprint. */
export interface ConversionCounts {
    readonly reviews: number;
    readonly conversations: number;
    readonly favorites: number;
    readonly calendars: number;
    readonly calendarExports: number;
    readonly promotions: number;
}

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
    readonly groups: readonly ConversionRow[];
    readonly units: readonly ConversionRow[];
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

/** Counts, per listing, the live rows that hang from it. */
async function readCounts(
    tx: DrizzleClient,
    ids: string[]
): Promise<(listingId: string) => ConversionCounts> {
    const total = { total: count() };
    const reviews = await tx
        .select({ id: accommodationReviews.accommodationId, ...total })
        .from(accommodationReviews)
        .where(
            and(
                inArray(accommodationReviews.accommodationId, ids),
                isNull(accommodationReviews.deletedAt)
            )
        )
        .groupBy(accommodationReviews.accommodationId);
    const inquiries = await tx
        .select({ id: conversations.accommodationId, ...total })
        .from(conversations)
        .where(and(inArray(conversations.accommodationId, ids), isNull(conversations.deletedAt)))
        .groupBy(conversations.accommodationId);
    const favorites = await tx
        .select({ id: userBookmarks.entityId, ...total })
        .from(userBookmarks)
        .where(
            and(
                eq(userBookmarks.entityType, EntityTypeEnum.ACCOMMODATION),
                inArray(userBookmarks.entityId, ids),
                isNull(userBookmarks.deletedAt)
            )
        )
        .groupBy(userBookmarks.entityId);
    const calendars = await tx
        .select({ id: accommodationCalendarSync.accommodationId, ...total })
        .from(accommodationCalendarSync)
        .where(
            and(
                inArray(accommodationCalendarSync.accommodationId, ids),
                eq(accommodationCalendarSync.isActive, true),
                isNull(accommodationCalendarSync.remoteDeletionPendingAt)
            )
        )
        .groupBy(accommodationCalendarSync.accommodationId);
    const calendarExports = await tx
        .select({ id: accommodationCalendarExport.accommodationId, ...total })
        .from(accommodationCalendarExport)
        .where(
            and(
                inArray(accommodationCalendarExport.accommodationId, ids),
                isNull(accommodationCalendarExport.revokedAt)
            )
        )
        .groupBy(accommodationCalendarExport.accommodationId);
    const promotions = await tx
        .select({ id: ownerPromotions.entityId, ...total })
        .from(ownerPromotions)
        .where(
            and(
                eq(ownerPromotions.entityType, 'accommodation'),
                inArray(ownerPromotions.entityId, ids),
                eq(ownerPromotions.lifecycleState, 'ACTIVE'),
                isNull(ownerPromotions.deletedAt)
            )
        )
        .groupBy(ownerPromotions.entityId);

    const of = (
        rows: readonly { readonly id: string | null; readonly total: number }[],
        listingId: string
    ) => rows.find(({ id }) => id === listingId)?.total ?? 0;
    return (listingId) => ({
        reviews: of(reviews, listingId),
        conversations: of(inquiries, listingId),
        favorites: of(favorites, listingId),
        calendars: of(calendars, listingId),
        calendarExports: of(calendarExports, listingId),
        promotions: of(promotions, listingId)
    });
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
    const readRows = (
        table:
            | typeof accommodationUnitGroups
            | typeof accommodationUnits
            | typeof accommodationCommonAreas
    ) =>
        tx
            .select({
                id: table.id,
                accommodationId: table.accommodationId,
                updatedAt: table.updatedAt
            })
            .from(table)
            .where(and(inArray(table.accommodationId, ids), isNull(table.deletedAt)));
    const groups = await readRows(accommodationUnitGroups);
    const units = await readRows(accommodationUnits);
    const areas = await readRows(accommodationCommonAreas);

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
    const countsOf = await readCounts(tx, ids);
    const paidAddons = await readPaidAddons(tx, ids);
    const repeatedCalendars = await readRepeatedCalendars(tx, ids);

    const faqsOf = byListing(faqs);
    const amenitiesOf = byListing(amenities);
    const featuresOf = byListing(features);
    const groupsOf = byListing(groups);
    const unitsOf = byListing(units);
    const areasOf = byListing(areas);
    return {
        targetId: conversion.targetAccommodationId,
        ownerId: conversion.ownerId,
        repeatedReviews: (authors?.total ?? 0) - (authors?.different ?? 0),
        repeatedCalendars,
        listings: listings.map((listing) => ({
            ...listing,
            firstPublishedAt:
                firstPublications.get(listing.id) ??
                (isPublishedByOwner(listing) ? listing.createdAt : null),
            photos: (photos.get(listing.id) ?? []).map(
                ({ id, updatedAt, state, isFeatured, sortOrder }) => ({
                    id,
                    updatedAt,
                    state,
                    isFeatured,
                    sortOrder
                })
            ),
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
