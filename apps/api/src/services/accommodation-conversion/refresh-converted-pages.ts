/**
 * Refreshes the public pages after a conversion is applied (HOS-55, U13.13).
 *
 * @module services/accommodation-conversion/refresh-converted-pages
 */
import type { SelectAccommodationConversion } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { resolveListingDestinationSlug, scheduleListingRevalidation } from '@repo/service-core';
import { describeErrorSafely } from '../../utils/describe-error-safely';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { apiLogger } from '../../utils/logger';

/** What a purge needs of a listing, as it was before the conversion. */
interface ListingBefore {
    readonly id: string;
    readonly slug: string;
    readonly destinationId: string | null;
    readonly publicationStatus: string;
}

/**
 * Asks for the refresh of the page of every listing of an applied conversion and of the lists that
 * show them. The ones that were joined are asked by the address they had, which is where their old
 * page is cached.
 *
 * Call it after the commit. It never throws: the conversion is already applied. A purge that fails
 * is logged. The periodic revalidation covers the lists, and a page expires by itself.
 *
 * @param input.conversion - The conversion, as `applyConversion` answered it
 */
export async function refreshConvertedPages({
    conversion
}: {
    readonly conversion: SelectAccommodationConversion;
}): Promise<void> {
    const { id: conversionId, targetAccommodationId } = conversion;
    const warn = (error: unknown) =>
        apiLogger.warn(
            { conversionId, cause: describeErrorSafely(error) },
            'The pages of a conversion were not refreshed'
        );
    try {
        // First: it also empties the answers this process has in memory, of every listing.
        await getListingPublicationPorts().afterCommit.revalidate({
            vertical: VerticalEnum.ACCOMMODATION,
            listingIds: [targetAccommodationId]
        });
    } catch (error) {
        warn(error);
    }
    try {
        // The stored copy is untyped: these are the columns `buildConversionSnapshot` keeps.
        const snapshot = conversion.snapshot as {
            readonly listings?: readonly ListingBefore[];
        } | null;
        const joined = (snapshot?.listings ?? []).filter(({ id }) => id !== targetAccommodationId);
        for (const listing of joined) {
            await scheduleListingRevalidation({
                entityType: 'accommodation',
                entity: listing,
                resolveDestinationSlug: resolveListingDestinationSlug,
                logger: apiLogger
            });
        }
    } catch (error) {
        warn(error);
    }
}
