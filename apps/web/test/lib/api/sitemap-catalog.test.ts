import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSitemapCatalog } from '../../../src/lib/api/sitemap-catalog';

const partnersPayload = {
    success: true,
    data: {
        items: [
            {
                id: '6d70477d-618f-4b6e-a04c-8cabc0543f72',
                slug: 'smoke-1115-b-gold',
                name: 'Smoke 1115-B Gold',
                lifecycleState: 'ACTIVE',
                type: {
                    slug: 'business',
                    name: 'Comercio',
                    nameI18n: { es: 'Comercio', en: 'Business', pt: 'Comércio' }
                },
                hasPublicPage: true
            }
        ],
        pagination: {
            page: 1,
            pageSize: 100,
            total: 1,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false
        }
    }
};

afterEach(() => vi.unstubAllGlobals());

describe('fetchSitemapCatalog item type', () => {
    it('parses the partners list whose type is an object and normalises it to its slug', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => Response.json(partnersPayload))
        );

        const items = await fetchSitemapCatalog({
            apiUrl: 'https://api.hospeda.test',
            resource: 'partners'
        });

        expect(items).toHaveLength(1);
        expect(items[0]?.slug).toBe('smoke-1115-b-gold');
        expect(items[0]?.type).toBe('business');
    });

    it('keeps a string type untouched', async () => {
        const payload = structuredClone(partnersPayload);
        (payload.data.items[0] as { type: unknown }).type = 'HOTEL';
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => Response.json(payload))
        );

        const items = await fetchSitemapCatalog({
            apiUrl: 'https://api.hospeda.test',
            resource: 'accommodations'
        });

        expect(items[0]?.type).toBe('HOTEL');
    });
});
