/**
 * How much hangs from each listing of a conversion, for the preview (HOS-55, U13.6).
 *
 * @module services/accommodation-conversion/conversion-counts-reader
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationReviews,
    and,
    conversations,
    count,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    ownerPromotions,
    userBookmarks
} from '@repo/db';
import { EntityTypeEnum } from '@repo/schemas';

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
 * Counts, per listing, the live rows that hang from it.
 *
 * @param tx - The snapshot of the reader
 * @param ids - The listings
 */
export async function readConversionCounts(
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
