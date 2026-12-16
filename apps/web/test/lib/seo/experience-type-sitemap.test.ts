/**
 * @file experience-type-sitemap.test.ts
 * @description Populated experience landings and fail-closed catalog loading (HOS-3040).
 */
import { ExperienceTypeEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveExperienceTypeSitemapCollections } from '../../../src/lib/seo/experience-type-sitemap';
import { GET } from '../../../src/pages/sitemap-[kind].xml';

vi.mock('../../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.hospeda.test',
    getSiteUrl: () => 'https://hospeda.test/',
    getCloudflareCacheTagEnvironment: () => 'test',
    isLoggingEnabled: () => false
}));

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('resolveExperienceTypeSitemapCollections', () => {
    it('keeps only populated known types with their matching catalog items', () => {
        const excursion = { slug: 'river-tour', type: ExperienceTypeEnum.EXCURSION };
        const culturalTour = { slug: 'museum-tour', type: ExperienceTypeEnum.CULTURAL_TOUR };
        const items = [excursion, culturalTour, { type: 'UNKNOWN' }, { slug: 'untyped' }];

        const collections = resolveExperienceTypeSitemapCollections({ items });

        expect(collections).toHaveLength(2);
        expect(collections).toContainEqual({
            path: '/experiencias/tipo/excursiones/',
            items: [excursion]
        });
        expect(collections).toContainEqual({
            path: '/experiencias/tipo/tours-culturales/',
            items: [culturalTour]
        });
    });

    it('emits no type landings for an empty catalog', () => {
        expect(resolveExperienceTypeSitemapCollections({ items: [] })).toEqual([]);
    });
});

describe('Experience sitemap catalog failures', () => {
    it.each([
        ['non-2xx', () => new Response('x', { status: 500 })],
        ['success false', () => new Response(JSON.stringify({ success: false }), { status: 200 })],
        ['malformed json', () => new Response('not json', { status: 200 })],
        [
            'missing pagination',
            () => new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })
        ],
        ['network rejection', () => Promise.reject(new Error('network'))]
    ] as const)('publishes no sitemap on %s', async (_label, make) => {
        vi.stubGlobal('fetch', vi.fn(make));

        const context = { params: { kind: 'experiences' } } as Parameters<typeof GET>[0];
        const response = await GET(context);

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(await response.text()).not.toContain('<urlset');
    });
});
