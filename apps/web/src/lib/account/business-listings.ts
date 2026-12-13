/**
 * @file business-listings.ts
 * @description Server-side read of every listing an actor owns, for «Mis fichas»
 * on `/mi-cuenta/negocios` (HOS-2756 section 6.5).
 *
 * It reuses the owner list endpoints the per-area lists already call
 * (`GET /protected/accommodations`, `/venues/mine`, `/experiences/mine`,
 * `/partners/mine`); no new API. Each read is gated by the same publisher area
 * policy as its list page, so an actor never triggers a read their own list
 * would refuse.
 *
 * A failed read is reported as `failed`, never as «no listings»: telling an
 * owner their listings are gone is worse than an error line (HOS-2421).
 *
 * @module lib/account/business-listings
 */

import type { BusinessListingInput, ListingsLoadState } from '@/lib/account/business-page';
import { canAccessPublisherArea } from '@/lib/account/publisher-access';
import { apiClient } from '@/lib/api/client';
import { partnersApi } from '@/lib/api/endpoints-protected';
import { fetchOwnerListingsWithState } from '@/lib/listing/owner-listings';
import { webLogger as logger } from '@/lib/logger';

/** Accommodations per page: the endpoint's maximum, so a portfolio is few requests. */
const ACCOMMODATION_PAGE_SIZE = 100;

/** Safety stop on the page loop (2,000 accommodations); reaching it reads as `failed`. */
const MAX_ACCOMMODATION_PAGES = 20;

/** The accommodation fields this module reads. */
interface AccommodationItem {
    readonly id: string;
    readonly name: string;
    readonly publicationStatus?: string | null;
}

/** Input of {@link fetchBusinessListings}. */
export interface FetchBusinessListingsInput {
    /** The request cookies, forwarded to the protected API. */
    readonly cookieHeader?: string;
    /** The session's effective permissions. */
    readonly permissions: readonly string[];
    /** Row-ownership answer for a live partner page. */
    readonly ownsPartner?: boolean;
}

/** Result of {@link fetchBusinessListings}. */
export interface BusinessListingsResult {
    readonly listings: readonly BusinessListingInput[];
    readonly loadState: ListingsLoadState;
}

/**
 * Reads every page of the actor's accommodations.
 *
 * @param input - Options object.
 * @param input.cookieHeader - The request cookies.
 * @returns The listings, or `null` when any page failed.
 */
async function fetchAccommodations({
    cookieHeader
}: {
    readonly cookieHeader?: string;
}): Promise<readonly BusinessListingInput[] | null> {
    const collected: BusinessListingInput[] = [];
    for (let page = 1; page <= MAX_ACCOMMODATION_PAGES; page += 1) {
        const result = await apiClient.getListProtected<AccommodationItem>({
            path: '/api/v1/protected/accommodations',
            params: {
                page,
                pageSize: ACCOMMODATION_PAGE_SIZE,
                sortBy: 'createdAt',
                sortOrder: 'desc'
            },
            cookieHeader
        });
        if (!result.ok) return null;
        const items = result.data.items;
        for (const item of items) {
            collected.push({
                id: item.id,
                vertical: 'accommodation',
                name: item.name,
                publicationStatus: item.publicationStatus ?? null
            });
        }
        const total = result.data.pagination.total;
        if (items.length === 0 || collected.length >= total) return collected;
    }
    return null;
}

/**
 * Reads the listings of one venue/experience vertical.
 *
 * @param input - Options object.
 * @param input.vertical - `venue` or `experience`.
 * @param input.cookieHeader - The request cookies.
 * @returns The listings, or `null` when the read failed.
 */
async function fetchVerticalListings({
    vertical,
    cookieHeader
}: {
    readonly vertical: 'venue' | 'experience';
    readonly cookieHeader?: string;
}): Promise<readonly BusinessListingInput[] | null> {
    try {
        const listings = await fetchOwnerListingsWithState({ vertical, cookieHeader });
        return listings.map((listing) => ({
            id: listing.id,
            vertical,
            name: listing.name,
            publicationStatus: listing.publicationStatus
        }));
    } catch {
        return null;
    }
}

/**
 * Reads the actor's partner page as a listing.
 *
 * @param input - Options object.
 * @param input.cookieHeader - The request cookies.
 * @returns A single listing, an empty list when the actor owns none, or `null` on failure.
 */
async function fetchPartner({
    cookieHeader
}: {
    readonly cookieHeader?: string;
}): Promise<readonly BusinessListingInput[] | null> {
    const result = await partnersApi.mine({ cookieHeader });
    if (!result.ok) return null;
    const { partner, presence } = result.data;
    if (partner === null) return [];
    let status: string;
    if (partner.revokedAt != null) status = 'REVOKED';
    else if (presence?.publicPage === 'visible') status = 'PUBLISHED';
    else status = 'DRAFT';
    return [{ id: partner.id, vertical: 'partner', name: partner.name, publicationStatus: status }];
}

/**
 * Reads the owned listings across accommodation, venue, experience and partner.
 * Reads run in parallel; one that fails marks the result `failed` while the
 * others' listings are still returned.
 *
 * @param input - See {@link FetchBusinessListingsInput}.
 * @returns The listings in vertical order and whether every read succeeded.
 */
export async function fetchBusinessListings({
    cookieHeader,
    permissions,
    ownsPartner = false
}: FetchBusinessListingsInput): Promise<BusinessListingsResult> {
    const can = (area: Parameters<typeof canAccessPublisherArea>[0]['area']) =>
        canAccessPublisherArea({ area, permissions, ownsPartner });
    const none: Promise<readonly BusinessListingInput[]> = Promise.resolve([]);

    const [accommodations, venues, experiences, partner] = await Promise.all([
        can('host') ? fetchAccommodations({ cookieHeader }) : none,
        can('venue') ? fetchVerticalListings({ vertical: 'venue', cookieHeader }) : none,
        can('experience') ? fetchVerticalListings({ vertical: 'experience', cookieHeader }) : none,
        can('partner') ? fetchPartner({ cookieHeader }) : none
    ]);

    const parts = [accommodations, venues, experiences, partner];
    const failed = parts.some((part) => part === null);
    if (failed) logger.warn('[negocios] a listing read failed');
    return {
        listings: parts.flatMap((part) => part ?? []),
        loadState: failed ? 'failed' : 'ok'
    };
}
