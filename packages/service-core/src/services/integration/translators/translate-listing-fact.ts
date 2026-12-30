import { mergedAccommodationSlug } from '@repo/schemas';
import type { IntegrationTranslator } from '../integration-translator.types';
import { type FactRow, factString } from './fact-values';
import type { IntegrationListingVerticalName, IntegrationReadPort } from './integration-read-port';
import { buildListingDrafts, type ListingSide, listingContact } from './listing-drafts';

/** The three listing tables and the vertical each one is (spec 7.3). */
export const LISTING_TABLE_VERTICALS = {
    accommodations: 'accommodation',
    venues: 'venue',
    experiences: 'experience'
} as const satisfies Readonly<Record<string, Exclude<IntegrationListingVerticalName, 'partner'>>>;

/**
 * The contract status of a listing. An accommodation that a merge joined to another one is deleted
 * and keeps its publication status, and the capture does not carry `deleted_at`: it is told by the
 * address the merge leaves it with, and it is `ARCHIVED`, like a deleted partner (HOS-55).
 */
function listingStatus(row: FactRow): string | null {
    const id = factString({ row, column: 'id' });
    const isMerged =
        id !== null && factString({ row, column: 'slug' }) === mergedAccommodationSlug(id);
    return isMerged ? 'ARCHIVED' : factString({ row, column: 'publication_status' });
}

/** One side of an accommodation / venue / experience fact, or null without an owner. */
function listingSide(input: {
    readonly row: FactRow;
    readonly ownerClosed: boolean;
}): ListingSide | null {
    const { row } = input;
    const ownerUserId = factString({ row, column: 'owner_id' });
    const name = factString({ row, column: 'name' });
    const slug = factString({ row, column: 'slug' });
    const status = listingStatus(row);
    if (ownerUserId === null || name === null || slug === null || status === null) return null;
    return {
        core: {
            ownerUserId,
            name,
            slug,
            destinationId: factString({ row, column: 'destination_id' }),
            contact: listingContact({ row, ownerClosed: input.ownerClosed })
        },
        status
    };
}

/**
 * Builds the translator of one listing table (HOS-2780 spec 7.3, 8.2).
 *
 * - INSERT → `listing.created`.
 * - `publication_status` changed → `listing.status_changed`.
 * - name, slug, destination, owner or contact (as mapped by `listingContact`)
 *   changed → `listing.updated`. `location` / `meeting_point` are not captured:
 *   the contract's `city` derives from the destination.
 *
 * `city` and `destinationName` come from the current destination; `publicUrl` is
 * set only while the listing is `PUBLISHED` (any other status has no public page).
 * The owner's contact fields are dropped when the owner's account is closed (AC-22).
 *
 * @param input - `{ vertical }` of the table.
 * @returns The table's translator.
 */
export function createListingTranslator(input: {
    readonly vertical: Exclude<IntegrationListingVerticalName, 'partner'>;
}): IntegrationTranslator<IntegrationReadPort> {
    const { vertical } = input;
    return async ({ fact, read }) => {
        const ownerId = factString({ row: fact.new, column: 'owner_id' });
        if (ownerId === null) return [];
        const ownerClosed = await read.isUserClosed({ userId: ownerId });
        const next = listingSide({ row: fact.new, ownerClosed });
        if (next === null) return [];
        const previous = fact.op === 'INSERT' ? null : listingSide({ row: fact.old, ownerClosed });
        if (fact.op === 'UPDATE' && previous === null) return [];

        const destinationId = next.core.destinationId;
        const destination = destinationId ? await read.readDestination({ destinationId }) : null;
        return buildListingDrafts({
            fact,
            vertical,
            previous,
            next,
            place: { city: destination?.city ?? null, destinationName: destination?.name ?? null },
            publicUrl:
                next.status === 'PUBLISHED'
                    ? read.listingPublicUrl({ vertical, slug: next.core.slug })
                    : null
        });
    };
}
