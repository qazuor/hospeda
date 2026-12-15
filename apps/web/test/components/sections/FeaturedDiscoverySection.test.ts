// turbo-inputs: package-internal
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api/client';
import { listFeaturedDiscovery, toDiscoveryCards } from '@/lib/api/discovery-listings';

vi.mock('@/lib/api/client', () => ({ apiClient: { getList: vi.fn() } }));

describe('featured discovery sections', () => {
    beforeEach(() => vi.resetAllMocks());

    it.each([
        ['venue', 'venues'],
        ['experience', 'experiences']
    ] as const)('requests only entitlement-featured %s cards from the public list', async (vertical, resource) => {
        vi.mocked(apiClient.getList).mockResolvedValue({
            ok: true,
            data: {
                items: [{ id: 'listing', name: 'Listing', isFeatured: true }],
                pagination: { page: 1, pageSize: 8, total: 1, totalPages: 1 }
            }
        });

        const result = await listFeaturedDiscovery({ vertical, pageSize: 8 });

        expect(apiClient.getList).toHaveBeenCalledOnce();
        expect(apiClient.getList).toHaveBeenCalledWith(
            expect.objectContaining({
                path: `/api/v1/public/${resource}`,
                params: {
                    isFeatured: true,
                    pageSize: 8,
                    sortBy: 'averageRating',
                    sortOrder: 'desc'
                }
            })
        );
        expect(
            result.ok && toDiscoveryCards({ items: result.data.items, vertical, locale: 'en' })
        ).toMatchObject([{ vertical, data: { isFeatured: true } }]);
    });

    it('places both grids on the home and omits the whole section when no cards are returned', () => {
        const section = readFileSync(
            resolve(__dirname, '../../../src/components/sections/FeaturedDiscoverySection.astro'),
            'utf8'
        );
        const home = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/index.astro'),
            'utf8'
        );

        expect(home).toMatch(
            /<FeaturedDiscoverySection[^>]+vertical="venue"[^>]+cards=\{featuredVenues\}/
        );
        expect(home).toMatch(
            /<FeaturedDiscoverySection[^>]+vertical="experience"[^>]+cards=\{featuredExperiences\}/
        );
        expect(section).toMatch(/\{cards\.length > 0 && \(\s*<section/);
        expect(section).toContain('class="grid-cards');
        expect(section).toContain('<SectionHeader');
        expect(section).toContain('<GradientButton');
    });
});
