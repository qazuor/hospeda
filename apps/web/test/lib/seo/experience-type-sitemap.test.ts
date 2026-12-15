/**
 * @file experience-type-sitemap.test.ts
 * @description Fail-closed behaviour of the experience type sitemap resolver (HOS-3040).
 */
import { ExperienceTypeEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPopulatedExperienceTypePaths } from '../../../src/lib/seo/experience-type-sitemap';

const API_URL = 'http://api.test';
const TYPES = Object.values(ExperienceTypeEnum);

function apiResponse(total: number): Response {
    return new Response(
        JSON.stringify({ success: true, data: { items: [], pagination: { total } } }),
        { status: 200 }
    );
}

function stubFetch(handler: (url: URL) => Promise<Response> | Response): void {
    vi.stubGlobal(
        'fetch',
        vi.fn((input: string | URL) => Promise.resolve(handler(new URL(String(input)))))
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('fetchPopulatedExperienceTypePaths', () => {
    it('queries the public list scoped by type and keeps only populated landings', async () => {
        const seen: string[] = [];
        stubFetch((url) => {
            const type = url.searchParams.get('type') ?? '';
            seen.push(type);
            return apiResponse(type === ExperienceTypeEnum.EXCURSION ? 2 : 0);
        });

        const paths = await fetchPopulatedExperienceTypePaths({ apiUrl: API_URL });

        expect(seen.sort()).toEqual([...TYPES].sort());
        expect(paths).toEqual(['/experiencias/tipo/excursiones/']);
    });

    it.each([
        ['non-2xx', () => new Response('x', { status: 500 })],
        ['success false', () => new Response(JSON.stringify({ success: false }), { status: 200 })],
        ['malformed json', () => new Response('not json', { status: 200 })],
        [
            'missing pagination',
            () => new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })
        ]
    ])('excludes everything on %s', async (_label, make) => {
        stubFetch(make);

        expect(await fetchPopulatedExperienceTypePaths({ apiUrl: API_URL })).toEqual([]);
    });

    it('excludes everything when fetch rejects', async () => {
        stubFetch(() => Promise.reject(new Error('network')));

        expect(await fetchPopulatedExperienceTypePaths({ apiUrl: API_URL })).toEqual([]);
    });
});
