/**
 * @file business-listings.test.ts
 * @description HOS-2756 section 6.5: the owner-list reads behind «Mis fichas»
 * are gated like their own list pages, paginate fully and report a failure.
 */

import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getListProtected, mine, fetchOwnerListingsWithState } = vi.hoisted(() => ({
    getListProtected: vi.fn(),
    mine: vi.fn(),
    fetchOwnerListingsWithState: vi.fn()
}));

vi.mock('../../../src/lib/api/client', () => ({ apiClient: { getListProtected } }));
vi.mock('../../../src/lib/api/endpoints-protected', () => ({ partnersApi: { mine } }));
vi.mock('../../../src/lib/listing/owner-listings', () => ({ fetchOwnerListingsWithState }));
vi.mock('../../../src/lib/logger', () => ({ webLogger: { warn: vi.fn(), error: vi.fn() } }));

import { fetchBusinessListings } from '../../../src/lib/account/business-listings';

const page = (ids: readonly string[], total: number) => ({
    ok: true,
    data: {
        items: ids.map((id) => ({ id, name: id, publicationStatus: 'PUBLISHED' })),
        pagination: { total }
    }
});

describe('fetchBusinessListings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('reads nothing for an actor with no business permission', async () => {
        const result = await fetchBusinessListings({ permissions: [] });
        expect(result).toEqual({ listings: [], loadState: 'ok' });
        expect(getListProtected).not.toHaveBeenCalled();
        expect(fetchOwnerListingsWithState).not.toHaveBeenCalled();
        expect(mine).not.toHaveBeenCalled();
    });

    it('walks every accommodation page', async () => {
        getListProtected
            .mockResolvedValueOnce(page(['a', 'b'], 3))
            .mockResolvedValueOnce(page(['c'], 3));
        const result = await fetchBusinessListings({
            permissions: [PermissionEnum.ACCOMMODATION_CREATE]
        });
        expect(result.listings.map((listing) => listing.id)).toEqual(['a', 'b', 'c']);
        expect(getListProtected).toHaveBeenCalledTimes(2);
        expect(result.loadState).toBe('ok');
    });

    it('merges venues, experiences and the partner page', async () => {
        fetchOwnerListingsWithState.mockImplementation(async ({ vertical }) => [
            { id: `${vertical}-1`, name: vertical, publicationStatus: 'DRAFT' }
        ]);
        mine.mockResolvedValue({
            ok: true,
            data: {
                partner: { id: 'p1', name: 'Aliado', revokedAt: null },
                presence: { publicPage: 'visible' }
            }
        });
        const result = await fetchBusinessListings({
            permissions: [PermissionEnum.VENUE_EDIT_OWN, PermissionEnum.EXPERIENCE_EDIT_OWN],
            ownsPartner: true
        });
        expect(
            result.listings.map((listing) => [listing.vertical, listing.publicationStatus])
        ).toEqual([
            ['venue', 'DRAFT'],
            ['experience', 'DRAFT'],
            ['partner', 'PUBLISHED']
        ]);
    });

    it('reports failed, keeping what the other reads returned', async () => {
        getListProtected.mockResolvedValue({ ok: false });
        fetchOwnerListingsWithState.mockResolvedValue([
            { id: 'v1', name: 'V', publicationStatus: 'PUBLISHED' }
        ]);
        const result = await fetchBusinessListings({
            permissions: [PermissionEnum.ACCOMMODATION_CREATE, PermissionEnum.VENUE_EDIT_OWN]
        });
        expect(result.loadState).toBe('failed');
        expect(result.listings.map((listing) => listing.id)).toEqual(['v1']);
    });
});
