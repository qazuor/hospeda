import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchVenueSitemapCollections } from '../../../src/lib/seo/venue-collection-sitemap';
import { listVenueBusinessLineCollections } from '../../../src/lib/venue/business-line-collection';

afterEach(() => vi.unstubAllGlobals());

describe('Venue collection sitemap', () => {
    it('retains rows for the selected line and omits empty lines', async () => {
        const [first] = listVenueBusinessLineCollections();
        if (!first) throw new Error('Expected a venue business line');
        const rows = [{ slug: 'venue', updatedAt: '2026-03-10T12:00:00Z' }];
        const fetch = vi.fn(async (target: string) => {
            const items =
                new URL(target).searchParams.get('businessLine') === first.businessLine ? rows : [];
            return Response.json({
                success: true,
                data: { items, pagination: { total: items.length, totalPages: 1 } }
            });
        });
        vi.stubGlobal('fetch', fetch);

        const collections = await fetchVenueSitemapCollections({
            apiUrl: 'https://api.example.test'
        });

        expect(collections).toEqual([
            { path: `/comer-y-salir/rubro/${first.urlSlug}/`, items: rows }
        ]);
        expect(fetch).toHaveBeenCalledTimes(listVenueBusinessLineCollections().length);
    });
});
