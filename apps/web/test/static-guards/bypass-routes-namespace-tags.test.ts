/**
 * @file bypass-routes-namespace-tags.test.ts
 * @description Every response that sets its OWN `Cache-Tag` carries the
 * deployment namespace (HOS-369 W1-2).
 *
 * These four families — `robots.txt`, `llms.txt` (+ `llms-full.txt`), the sitemaps and the RSS
 * feeds — are the ones a namespace change silently misses. They short-circuit
 * `isStaticAssetRoute` on their `.txt`/`.xml` extension, so the middleware
 * collector never sees them, and their caching is one entry in a headers
 * literal rather than anything that looks like cache code. An un-namespaced tag
 * here would purge nothing while every page-level test stayed green.
 *
 * `/api/og` is deliberately absent: it is content-addressed by its query string
 * and has no entity to purge by, so it emits no tag at all.
 *
 * The expected prefix is written as a literal rather than derived from
 * `resolveCacheTagEnvironment` — a fixture computed by the code under test
 * cannot fail when that code changes.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

const NS = 'test:';

/** The environment catch-all every cacheable response leads with (HOS-369). */
const CATCH_ALL = `${NS}all`;

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getSiteUrl: () => 'https://hospeda.com.ar',
        getNoindexHosts: () => undefined
    };
});

/**
 * The llms routes are exercised for their HEADERS only: the catalog loader and
 * the markdown renderer are replaced, so the cold import of `@repo/schemas` +
 * every locale (≈3s locally, past vitest's timeout on CI) and the API read
 * stay out of this guard. Bodies and the fail-closed read are covered by
 * `test/pages/llms-*.test.ts`; the tags and `Cache-Control` asserted here are
 * still produced by the real `llms-response.ts`.
 */
vi.mock('@/lib/seo/llms-catalog', () => ({
    loadLlmsCatalog: vi.fn(async () => ({
        destinations: [],
        accommodations: [],
        events: [],
        posts: [],
        venues: [],
        experiences: []
    }))
}));
vi.mock('@/lib/seo/llms-markdown', () => ({
    renderLlmsIndex: () => '# Hospeda\n',
    renderLlmsFull: () => '# Hospeda\n',
    renderLlmsUnavailable: () => 'unavailable\n'
}));

/** Every `Cache-Tag` value a response carries, split on the list separator. */
function tagsOf(response: Response): readonly string[] {
    const header = response.headers.get('Cache-Tag');
    return header === null ? [] : header.split(',');
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('routes that bypass the middleware collector', () => {
    it('robots.txt tags itself with a namespaced site-config tag', async () => {
        const { GET } = await import('../../src/pages/robots.txt.js');
        const response = await GET({
            request: new Request('https://hospeda.com.ar/robots.txt', {
                headers: { host: 'hospeda.com.ar' }
            })
        } as never);

        expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600');
        expect(tagsOf(response)).toEqual([CATCH_ALL, `${NS}site-config`]);
    });

    it('llms.txt tags itself with namespaced site-config and collection tags', async () => {
        const { GET } = await import('../../src/pages/llms.txt.js');
        const response = await GET({
            request: new Request('https://hospeda.com.ar/llms.txt', {
                headers: { host: 'hospeda.com.ar' }
            })
        } as never);

        expect(response.headers.get('Cache-Control')).toBe(
            'public, s-maxage=3600, stale-while-revalidate=3600'
        );
        expect(tagsOf(response)).toEqual([
            CATCH_ALL,
            `${NS}site-config`,
            `${NS}list-dest`,
            `${NS}list-accom`,
            `${NS}list-event`,
            `${NS}list-post`,
            `${NS}list-venue`,
            `${NS}list-exp`
        ]);
    });

    it('llms-full.txt tags itself with every namespaced collection tag', async () => {
        const { GET } = await import('../../src/pages/llms-full.txt.js');
        const response = await GET({
            request: new Request('https://hospeda.com.ar/llms-full.txt', {
                headers: { host: 'hospeda.com.ar' }
            })
        } as never);

        expect(tagsOf(response)).toEqual([
            CATCH_ALL,
            `${NS}site-config`,
            `${NS}list-dest`,
            `${NS}list-accom`,
            `${NS}list-event`,
            `${NS}list-post`,
            `${NS}list-venue`,
            `${NS}list-exp`
        ]);
    });

    it('the sitemap headers namespace every collection tag', async () => {
        const { getSitemapResponseHeaders } = await import('../../src/lib/seo/sitemap-xml.js');
        const headers = getSitemapResponseHeaders();

        const tags = String(headers['Cache-Tag']).split(',');
        // `list-venue` / `list-exp` arrived with HOS-369 W2-4. Kept
        // enumerated rather than derived so a new collection has to be
        // acknowledged here rather than silently absorbed.
        expect(tags).toEqual([
            CATCH_ALL,
            `${NS}list-accom`,
            `${NS}list-dest`,
            `${NS}list-event`,
            `${NS}list-post`,
            `${NS}list-venue`,
            `${NS}list-exp`
        ]);
        expect(headers['Cache-Control']).toBe(
            'public, max-age=86400, stale-while-revalidate=86400'
        );
    });

    it('every emitted tag carries a recognised namespace, never the bare vocabulary', async () => {
        // The generic form of the three assertions above: whatever these
        // surfaces tag themselves with, it must not be a tag the purger would
        // never address.
        const { getSitemapResponseHeaders } = await import('../../src/lib/seo/sitemap-xml.js');
        const { GET: robots } = await import('../../src/pages/robots.txt.js');
        const { GET: llms } = await import('../../src/pages/llms.txt.js');
        const { GET: llmsFull } = await import('../../src/pages/llms-full.txt.js');

        const request = new Request('https://hospeda.com.ar/x', {
            headers: { host: 'hospeda.com.ar' }
        });

        const emitted = [
            ...tagsOf(await robots({ request } as never)),
            ...tagsOf(await llms({ request } as never)),
            ...tagsOf(await llmsFull({ request } as never)),
            ...String(getSitemapResponseHeaders()['Cache-Tag']).split(',')
        ];

        expect(emitted.length).toBeGreaterThan(0);
        for (const tag of emitted) {
            expect(tag.startsWith(NS)).toBe(true);
        }
    });
});
