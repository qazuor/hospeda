/**
 * @file collection-sitemap.test.ts
 * @description The combined sitemap reader returns venue collections and
 * experience types, and one failing family never hides the other.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPopulatedCollectionPaths } from '../../../src/lib/seo/collection-sitemap';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('fetchPopulatedCollectionPaths', () => {
    it('returns paths from both the venue and the experience readers', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn((input: string | URL) => {
                const url = String(input);
                const populated = url.includes('/venues?') || url.includes('type=EXCURSION');
                return Promise.resolve(
                    new Response(
                        JSON.stringify({
                            success: true,
                            data: { pagination: { total: populated ? 1 : 0 } }
                        }),
                        { status: 200 }
                    )
                );
            })
        );

        const paths = await fetchPopulatedCollectionPaths({ apiUrl: 'http://api.test' });

        expect(paths).toContain('/experiencias/tipo/excursiones/');
        expect(paths.some((p) => p.startsWith('/comer-y-salir/rubro/'))).toBe(true);
    });
});
