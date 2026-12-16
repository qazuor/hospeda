/**
 * @fileoverview
 * Unit tests for the dynamic sitemap endpoint (src/pages/sitemap-dynamic.xml.ts).
 *
 * Strategy: mock fetch() and the env helpers, then call the GET handler directly.
 * Asserts that:
 *  - Valid XML is returned with correct Content-Type and Cache-Control headers.
 *  - Each entity (accommodation, destination, event, post, venue, experience)
 *    is represented in the output.
 *  - All 3 locales (es, en, pt) are emitted for each entity.
 *  - Correct URL path prefixes are used (/alojamientos/, /destinos/, /eventos/, /publicaciones/).
 *  - SPEC-157 REQ-2: the es locale carries the /es prefix so sitemap URLs match
 *    the page canonical (the unprefixed form 302-redirects, breaking crawl trust).
 *  - Partial success: when one entity fetch fails, the others still appear.
 *  - Empty state: when all fetches fail, valid XML with an empty <urlset> is returned.
 *  - Cache headers: Cache-Control is public, max-age=86400, stale-while-revalidate=86400.
 */

import { businessLineToUrlSlug } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApiUrl } from '../../src/lib/env';
import { agendaYears } from '../../src/lib/events/annual-agenda';
import {
    ACCOMMODATION_TYPE_SLUG_BY_ENUM,
    EVENT_CATEGORY_SLUG_BY_ENUM
} from '../../src/lib/facet-slugs';
import * as mod from '../../src/pages/sitemap-dynamic.xml.js';

// ---------------------------------------------------------------------------
// Module-level mocks — must be declared before importing the module under test
// ---------------------------------------------------------------------------

vi.mock('../../src/lib/env', () => ({
    getApiUrl: vi.fn(() => 'http://api.test'),
    getInternalApiUrl: vi.fn(() => undefined),
    getInternalRequestSecret: vi.fn(() => undefined),
    getSiteUrl: vi.fn(() => 'https://hospeda.test')
}));

it('includes only populated annual agendas, in all three locales', async () => {
    const {
        years: [current, next]
    } = agendaYears({ now: new Date() });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string) => {
            const url = new URL(input);
            if (
                url.pathname === '/api/v1/public/events' &&
                url.searchParams.get('startDateAfter')?.startsWith(String(next))
            ) {
                const item = {
                    slug: 'festival',
                    date: { start: `${next}-01-01T00:00:00Z` },
                    location: { cityDestination: { path: '/argentina/entre-rios/colon' } }
                };
                return makeApiResponse([item]);
            }
            return makeEmptyApiResponse();
        })
    );

    const response = await mod.GET({} as Parameters<typeof mod.GET>[0]);
    const xml = await response.text();

    for (const lang of ['es', 'en', 'pt']) {
        expect(xml).toContain(`<loc>https://hospeda.test/${lang}/eventos/agenda/${next}/</loc>`);
        expect(xml).not.toContain(`/${lang}/eventos/agenda/${current}/`);
    }
    vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Mirrors the REAL public API list shape: { success, data: { items, pagination } }.
// (The previous mock used data.data, which masked the empty-sitemap bug.)
function makeApiResponse(
    items: Array<{
        slug: string;
        updatedAt?: string;
        hasPublicPage?: boolean;
        description?: string | null;
    }>
): Response {
    return new Response(
        JSON.stringify({
            success: true,
            data: {
                items,
                pagination: { page: 1, pageSize: 200, total: items.length, totalPages: 1 }
            }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
}

function makeEmptyApiResponse(): Response {
    return new Response(
        JSON.stringify({
            success: true,
            data: { items: [], pagination: { page: 1, pageSize: 200, total: 0, totalPages: 0 } }
        }),
        {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        }
    );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('sitemap-dynamic.xml — GET handler', () => {
    let GET: (req: { url?: string }) => Promise<Response>;

    beforeEach(async () => {
        vi.resetModules();
        vi.clearAllMocks();

        // Re-import after resetModules to pick up fresh mocks

        GET = mod.GET as typeof GET;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('lists only partner items with a page entitlement and a description', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn((input: string | URL | Request) => {
                const url = String(input);
                if (url.includes('/partners?')) {
                    return Promise.resolve(
                        makeApiResponse([
                            {
                                slug: 'gold-partner',
                                hasPublicPage: true,
                                description: 'A description'
                            },
                            {
                                slug: 'silver-partner',
                                hasPublicPage: false,
                                description: 'A description'
                            },
                            { slug: 'thin-partner', hasPublicPage: true, description: '  ' }
                        ])
                    );
                }
                return Promise.resolve(makeEmptyApiResponse());
            })
        );

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('https://hospeda.test/es/partners/gold-partner/');
        expect(body).not.toContain('/partners/silver-partner/');
        expect(body).not.toContain('/partners/thin-partner/');
    });

    it('returns XML with correct Content-Type header', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

        const response = await GET({});
        expect(response.headers.get('Content-Type')).toContain('application/xml');
    });

    it('returns Cache-Control: public, max-age=86400, stale-while-revalidate=86400', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

        const response = await GET({});
        expect(response.headers.get('Cache-Control')).toBe(
            'public, max-age=86400, stale-while-revalidate=86400'
        );
    });

    it('returns status 200 with valid XML structure', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

        const response = await GET({});
        expect(response.status).toBe(200);

        const body = await response.text();
        expect(body).toContain('<?xml version="1.0" encoding="UTF-8"?>');
        expect(body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
        expect(body).toContain('</urlset>');
    });

    it('emits accommodation entries with /alojamientos/ path for all 3 locales', async () => {
        const fetchMock = vi.fn();

        // accommodations
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(
                makeApiResponse([{ slug: 'hotel-solanas', updatedAt: '2026-01-15T00:00:00.000Z' }])
            )
        );
        // second page accommodations (empty = stop)
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // destinations, events, posts — all empty
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        // es locale — /es prefix (matches the page canonical; SPEC-157 REQ-2)
        expect(body).toContain('https://hospeda.test/es/alojamientos/hotel-solanas/');
        // en locale
        expect(body).toContain('https://hospeda.test/en/alojamientos/hotel-solanas/');
        // pt locale
        expect(body).toContain('https://hospeda.test/pt/alojamientos/hotel-solanas/');
    });

    it('does not send a status query param to the API (regression: status=published -> HTTP 400)', async () => {
        // The public list endpoints reject an unknown `status` param with HTTP 400,
        // which previously made every entity fetch fail and the sitemap come back empty.
        const fetchMock = vi.fn().mockResolvedValue(makeEmptyApiResponse());
        vi.stubGlobal('fetch', fetchMock);

        await GET({});

        expect(fetchMock).toHaveBeenCalled();
        for (const call of fetchMock.mock.calls) {
            expect(String(call[0])).not.toContain('status=');
        }
    });

    it('requests pageSize <= 100 (regression: pageSize=200 -> HTTP 400 -> empty sitemap)', async () => {
        // The public list endpoints cap pageSize at 100; a larger value returns
        // HTTP 400, breaking the fetch loop on the first page so the sitemap came
        // back empty. The request must never exceed the API maximum.
        const fetchMock = vi.fn().mockResolvedValue(makeEmptyApiResponse());
        vi.stubGlobal('fetch', fetchMock);

        await GET({});

        expect(fetchMock).toHaveBeenCalled();
        for (const call of fetchMock.mock.calls) {
            const pageSize = Number(new URL(String(call[0])).searchParams.get('pageSize'));
            expect(pageSize).toBeLessThanOrEqual(100);
        }
    });

    it('emits destination entries with /destinos/ path for all 3 locales', async () => {
        const fetchMock = vi.fn();

        // accommodations empty (2 calls: page1 empty)
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // destinations: 1 non-thin item (has accommodations → stays in the sitemap)
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'concordia', accommodationsCount: 5 }]))
        );
        // destinations page 2 empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // events and posts empty
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('https://hospeda.test/es/destinos/concordia/');
        expect(body).toContain('https://hospeda.test/en/destinos/concordia/');
        expect(body).toContain('https://hospeda.test/pt/destinos/concordia/');
    });

    it('excludes thin destinations (no accommodations/events/attractions) from the sitemap', async () => {
        // HOS-117 T-006: a destination with zero accommodations, events, and
        // attractions must NOT appear in the sitemap (matches its noindex page).
        const fetchMock = vi.fn();

        // accommodations empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // destinations page 1: one real (has attractions) + one thin (all empty)
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(
                makeApiResponse([
                    {
                        slug: 'colon',
                        accommodationsCount: 0,
                        attractions: [{}, {}],
                        eventsCount: 0
                    },
                    { slug: 'ghost-town', accommodationsCount: 0, attractions: [], eventsCount: 0 }
                ])
            )
        );
        // destinations page 2 empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // events, posts, venue, experiences empty
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        // Real destination (has attractions) stays in.
        expect(body).toContain('https://hospeda.test/es/destinos/colon/');
        // Thin destination is excluded from all locales.
        expect(body).not.toContain('destinos/ghost-town/');
    });

    it('emits event entries with /eventos/ path for all 3 locales', async () => {
        const fetchMock = vi.fn();

        // accommodations empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // destinations empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // events: 1 item
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'festival-litoral-2026' }]))
        );
        // events page 2 empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // posts empty
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('https://hospeda.test/es/eventos/festival-litoral-2026/');
        expect(body).toContain('https://hospeda.test/en/eventos/festival-litoral-2026/');
        expect(body).toContain('https://hospeda.test/pt/eventos/festival-litoral-2026/');
    });

    it('emits post entries with /publicaciones/ path for all 3 locales', async () => {
        const fetchMock = vi.fn();

        // accommodations, destinations, events — all empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // posts: 1 item
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'turismo-litoral' }]))
        );
        // posts page 2 empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('https://hospeda.test/es/publicaciones/turismo-litoral/');
        expect(body).toContain('https://hospeda.test/en/publicaciones/turismo-litoral/');
        expect(body).toContain('https://hospeda.test/pt/publicaciones/turismo-litoral/');
    });

    it('emits venue entries with /comer-y-salir/ path for all 3 locales', async () => {
        const fetchMock = vi.fn();

        // accommodations, destinations, events, posts — all empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // venues: 1 item
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'la-parrilla-del-puerto' }]))
        );
        // venues page 2 empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // experiences empty
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('https://hospeda.test/es/comer-y-salir/la-parrilla-del-puerto/');
        expect(body).toContain('https://hospeda.test/en/comer-y-salir/la-parrilla-del-puerto/');
        expect(body).toContain('https://hospeda.test/pt/comer-y-salir/la-parrilla-del-puerto/');
    });

    it('emits experience entries with /experiencias/ path for all 3 locales', async () => {
        const fetchMock = vi.fn();

        // accommodations, destinations, events, posts, venues — all empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));
        // experiences: 1 item
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'excursion-rio-uruguay-concepcion' }]))
        );
        // experiences page 2 empty
        fetchMock.mockImplementationOnce(() => Promise.resolve(makeEmptyApiResponse()));

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain(
            'https://hospeda.test/es/experiencias/excursion-rio-uruguay-concepcion/'
        );
        expect(body).toContain(
            'https://hospeda.test/en/experiencias/excursion-rio-uruguay-concepcion/'
        );
        expect(body).toContain(
            'https://hospeda.test/pt/experiencias/excursion-rio-uruguay-concepcion/'
        );
    });

    it('emits listing pages at priority 0.7 but NOT the home (home lives in static sitemap)', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

        const response = await GET({});
        const body = await response.text();

        // Entity listing pages belong here: their content is the entity set.
        expect(body).toContain('<loc>https://hospeda.test/es/comer-y-salir/</loc>');
        expect(body).toContain('<loc>https://hospeda.test/es/experiencias/</loc>');
        expect(body).toContain('<priority>0.7</priority>');
        // Home belongs to /sitemap-static.xml (priority 1.0). Emitting it here
        // too would put the same URL in two sitemaps.
        expect(body).not.toContain('<loc>https://hospeda.test/es/</loc>');
    });

    it('emits every es-locale URL with the /es prefix (SPEC-157 REQ-2 regression)', async () => {
        const fetchMock = vi.fn();

        // accommodations: 1 item on page 1, empty thereafter
        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'casa-rio' }]))
        );
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        // The es URL MUST carry the /es prefix so it matches the page canonical
        // and returns HTTP 200 — the unprefixed form 302-redirects to /es/.
        expect(body).toContain('<loc>https://hospeda.test/es/alojamientos/casa-rio/</loc>');
        // And the unprefixed es form must NOT be emitted as a <loc>.
        expect(body).not.toContain('<loc>https://hospeda.test/alojamientos/casa-rio/</loc>');
    });

    it('includes lastmod when updatedAt is present', async () => {
        const fetchMock = vi.fn();

        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(
                makeApiResponse([{ slug: 'cabana-norte', updatedAt: '2026-03-10T12:00:00.000Z' }])
            )
        );
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('<lastmod>2026-03-10T12:00:00.000Z</lastmod>');
    });

    it('includes changefreq=weekly and priority=0.8', async () => {
        const fetchMock = vi.fn();

        fetchMock.mockImplementationOnce(() =>
            Promise.resolve(makeApiResponse([{ slug: 'hotel-test' }]))
        );
        fetchMock.mockResolvedValue(makeEmptyApiResponse());

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        const body = await response.text();

        expect(body).toContain('<changefreq>weekly</changefreq>');
        expect(body).toContain('<priority>0.8</priority>');
    });

    it('returns partial sitemap when one entity fetch fails (other entities still present)', async () => {
        // Use a URL-based mock so order does not depend on call sequence.
        // All fetches happen in parallel via Promise.allSettled.
        const fetchMock = vi.fn().mockImplementation((url: string) => {
            const urlStr = String(url);

            // Destinations endpoint always fails
            if (urlStr.includes('/destinations')) {
                return Promise.reject(new Error('Network error'));
            }

            // Accommodations — return one item on page 1, empty on page 2
            if (urlStr.includes('/accommodations')) {
                if (urlStr.includes('page=1')) {
                    return Promise.resolve(makeApiResponse([{ slug: 'ok-accommodation' }]));
                }
                return Promise.resolve(makeEmptyApiResponse());
            }

            // Events — return one item on page 1, empty on page 2
            if (urlStr.includes('/events')) {
                if (urlStr.includes('page=1')) {
                    return Promise.resolve(makeApiResponse([{ slug: 'ok-event' }]));
                }
                return Promise.resolve(makeEmptyApiResponse());
            }

            // Posts — return one item on page 1, empty on page 2
            if (urlStr.includes('/posts')) {
                if (urlStr.includes('page=1')) {
                    return Promise.resolve(makeApiResponse([{ slug: 'ok-post' }]));
                }
                return Promise.resolve(makeEmptyApiResponse());
            }

            return Promise.resolve(makeEmptyApiResponse());
        });

        vi.stubGlobal('fetch', fetchMock);

        const response = await GET({});
        expect(response.status).toBe(200);

        const body = await response.text();

        // Accommodation, event, and post entries still present
        expect(body).toContain('/alojamientos/ok-accommodation/');
        expect(body).toContain('/eventos/ok-event/');
        expect(body).toContain('/publicaciones/ok-post/');

        // Destination detail absent (fetch failed); listing still present
        expect(body).not.toContain('/destinos/concordia');
        expect(body).toContain('/es/destinos/</loc>');

        // XML is still valid
        expect(body).toContain('<?xml version="1.0"');
        expect(body).toContain('</urlset>');
    });

    it('returns valid XML with only the static facet-landing entries when all API-backed fetches fail', async () => {
        // SPEC-306: event category / accommodation type entries are static
        // (enum-derived, no API fetch), so they still appear even when every
        // API-backed entity fetch fails.
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('All down')));

        const response = await GET({});
        expect(response.status).toBe(200);

        const body = await response.text();
        expect(body).toContain('<?xml version="1.0"');
        expect(body).toContain('<urlset');
        expect(body).toContain('</urlset>');
        // Listing pages are always emitted (priority 0.7) even when API fetches fail.
        // Home is NOT emitted here — it belongs to /sitemap-static.xml.
        expect(body).not.toContain('<loc>https://hospeda.test/es/</loc>');
        expect(body).toContain('<loc>https://hospeda.test/es/alojamientos/</loc>');
        expect(body).toContain('<loc>https://hospeda.test/es/destinos/</loc>');
        expect(body).toContain('<loc>https://hospeda.test/es/comer-y-salir/</loc>');
        expect(body).toContain('<loc>https://hospeda.test/es/experiencias/</loc>');
        // No API-backed entity detail entries
        expect(body).not.toContain('/alojamientos/hotel');
        expect(body).not.toContain('/destinos/concordia');
        expect(body).not.toContain('/eventos/festival');
        expect(body).not.toContain('/publicaciones/turismo');
        // Static facet-landing entries are still present (canonical Spanish
        // slugs — H-110; `music`/`hotel` happen to be identical in both
        // languages, so this assertion alone would not catch a regression).
        expect(body).toContain('/eventos/categoria/musica/');
        expect(body).toContain('/alojamientos/tipo/hotel/');
    });

    it('returns HTTP 503 when env is not configured', async () => {
        vi.mocked(getApiUrl).mockImplementationOnce(() => {
            throw new Error('env not configured');
        });

        vi.stubGlobal('fetch', vi.fn());

        const response = await GET({});
        expect(response.status).toBe(503);
    });

    // SPEC-157 REQ-12: hreflang alternates so Googlebot associates the es/en/pt
    // versions of each entity. The static sitemap already emits these via its
    // serialize() hook; the dynamic one must mirror it.
    describe('hreflang alternates (SPEC-157 REQ-12)', () => {
        function fetchWithOneAccommodation(slug: string) {
            const fetchMock = vi.fn();
            fetchMock.mockImplementationOnce(() => Promise.resolve(makeApiResponse([{ slug }])));
            fetchMock.mockResolvedValue(makeEmptyApiResponse());
            vi.stubGlobal('fetch', fetchMock);
            return GET({});
        }

        it('declares the xhtml namespace on the <urlset>', async () => {
            const body = await (await fetchWithOneAccommodation('casa-rio')).text();
            expect(body).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
        });

        it('emits es/en/pt xhtml:link alternates for each URL', async () => {
            const body = await (await fetchWithOneAccommodation('casa-rio')).text();
            expect(body).toContain(
                '<xhtml:link rel="alternate" hreflang="es" href="https://hospeda.test/es/alojamientos/casa-rio/"'
            );
            expect(body).toContain(
                '<xhtml:link rel="alternate" hreflang="en" href="https://hospeda.test/en/alojamientos/casa-rio/"'
            );
            expect(body).toContain(
                '<xhtml:link rel="alternate" hreflang="pt" href="https://hospeda.test/pt/alojamientos/casa-rio/"'
            );
        });

        it('emits an x-default alternate pointing to the Spanish URL', async () => {
            const body = await (await fetchWithOneAccommodation('casa-rio')).text();
            expect(body).toContain(
                '<xhtml:link rel="alternate" hreflang="x-default" href="https://hospeda.test/es/alojamientos/casa-rio/"'
            );
        });
    });

    // SPEC-306: event category and accommodation type facet landings are
    // static (enum-derived) entries, independent of the API fetches above.
    // H-110: the path segment is the owner-approved canonical Spanish slug —
    // sourced from `@/lib/facet-slugs` (the same map the landing pages and
    // the middleware redirect resolve against), NOT a hardcoded list here,
    // so this test can never silently drift from the real slug map.
    describe('facet-landing static entries (SPEC-306, Spanish slugs since H-110)', () => {
        it('emits all 9 event category landings with /eventos/categoria/ path for all 3 locales', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

            const response = await GET({});
            const body = await response.text();

            const categorySlugs = Object.values(EVENT_CATEGORY_SLUG_BY_ENUM);
            expect(categorySlugs).toHaveLength(9);

            for (const slug of categorySlugs) {
                expect(body).toContain(`https://hospeda.test/es/eventos/categoria/${slug}/`);
                expect(body).toContain(`https://hospeda.test/en/eventos/categoria/${slug}/`);
                expect(body).toContain(`https://hospeda.test/pt/eventos/categoria/${slug}/`);
            }
        });

        it('emits all 13 accommodation type landings with /alojamientos/tipo/ path for all 3 locales', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

            const response = await GET({});
            const body = await response.text();

            const typeSlugs = Object.values(ACCOMMODATION_TYPE_SLUG_BY_ENUM);
            expect(typeSlugs).toHaveLength(13);

            for (const slug of typeSlugs) {
                expect(body).toContain(`https://hospeda.test/es/alojamientos/tipo/${slug}/`);
                expect(body).toContain(`https://hospeda.test/en/alojamientos/tipo/${slug}/`);
                expect(body).toContain(`https://hospeda.test/pt/alojamientos/tipo/${slug}/`);
            }
        });

        it('does NOT emit any of the retired legacy English slugs (e.g. country-house, cabin, food category)', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

            const response = await GET({});
            const body = await response.text();

            expect(body).not.toContain('/alojamientos/tipo/country-house/');
            expect(body).not.toContain('/alojamientos/tipo/cabin/');
            expect(body).not.toContain('/alojamientos/tipo/apartment/');
            const retiredFoodCategorySlug = ['gastro', 'nomy'].join('');
            expect(body).not.toContain(`/eventos/categoria/${retiredFoodCategorySlug}/`);
            expect(body).not.toContain('/eventos/categoria/culture/');
        });

        it('uses changefreq=monthly and priority=0.7 for facet-landing entries (no lastmod)', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeEmptyApiResponse()));

            const response = await GET({});
            const body = await response.text();

            const musicEntryStart = body.indexOf('/eventos/categoria/musica/');
            const musicEntryBlock = body.slice(musicEntryStart, musicEntryStart + 300);
            expect(musicEntryBlock).toContain('<changefreq>monthly</changefreq>');
            expect(musicEntryBlock).toContain('<priority>0.7</priority>');
            expect(musicEntryBlock).not.toContain('<lastmod>');
        });
    });

    describe('attraction facet landings', () => {
        /**
         * Mocks the two endpoints the attraction filter depends on: the
         * attraction catalog (slug + id) and the destinations that embed the
         * attractions they offer (id only, no slug — hence the id join).
         */
        function stubAttractionFetch(options: {
            catalog: Array<{ slug: string; id: string }>;
            destinationAttractionIds: string[][];
        }): void {
            const fetchMock = vi.fn().mockImplementation((url: string) => {
                const urlStr = String(url);
                const isFirstPage = urlStr.includes('page=1');

                if (urlStr.includes('/attractions')) {
                    return Promise.resolve(
                        isFirstPage ? makeApiResponse(options.catalog) : makeEmptyApiResponse()
                    );
                }

                if (urlStr.includes('/destinations')) {
                    if (!isFirstPage) return Promise.resolve(makeEmptyApiResponse());
                    const items = options.destinationAttractionIds.map((ids, index) => ({
                        slug: `destino-${index}`,
                        attractions: ids.map((id) => ({ id }))
                    }));
                    return Promise.resolve(makeApiResponse(items));
                }

                return Promise.resolve(makeEmptyApiResponse());
            });
            vi.stubGlobal('fetch', fetchMock);
        }

        it('emits a landing for an attraction a destination offers', async () => {
            stubAttractionFetch({
                catalog: [{ slug: 'playa-fluvial', id: 'attr-1' }],
                destinationAttractionIds: [['attr-1']]
            });

            const body = await (await GET({})).text();
            expect(body).toContain('/es/destinos/atraccion/playa-fluvial/');
        });

        it('omits an attraction no destination offers, which would render an empty page', async () => {
            stubAttractionFetch({
                catalog: [
                    { slug: 'playa-fluvial', id: 'attr-1' },
                    { slug: 'anfiteatro', id: 'attr-2' }
                ],
                destinationAttractionIds: [['attr-1']]
            });

            const body = await (await GET({})).text();
            expect(body).toContain('/es/destinos/atraccion/playa-fluvial/');
            expect(body).not.toContain('/es/destinos/atraccion/anfiteatro/');
        });

        it('emits every locale for an in-use attraction', async () => {
            stubAttractionFetch({
                catalog: [{ slug: 'costanera', id: 'attr-9' }],
                destinationAttractionIds: [['attr-9']]
            });

            const body = await (await GET({})).text();
            for (const locale of ['es', 'en', 'pt']) {
                expect(body).toContain(`/${locale}/destinos/atraccion/costanera/`);
            }
        });

        it('emits no attraction landing when the destination fetch fails', async () => {
            // Without destinations there is no membership set, so nothing can be
            // proven in use — the sitemap must not advertise the whole catalog.
            const fetchMock = vi.fn().mockImplementation((url: string) => {
                const urlStr = String(url);
                if (urlStr.includes('/destinations')) {
                    return Promise.reject(new Error('Network error'));
                }
                if (urlStr.includes('/attractions') && urlStr.includes('page=1')) {
                    return Promise.resolve(makeApiResponse([{ slug: 'playa-fluvial', id: 'a1' }]));
                }
                return Promise.resolve(makeEmptyApiResponse());
            });
            vi.stubGlobal('fetch', fetchMock);

            const body = await (await GET({})).text();
            expect(body).not.toContain('/destinos/atraccion/');
        });

        it('tolerates a destination with no embedded attractions', async () => {
            stubAttractionFetch({
                catalog: [{ slug: 'playa-fluvial', id: 'attr-1' }],
                destinationAttractionIds: [[], ['attr-1']]
            });

            const body = await (await GET({})).text();
            expect(body).toContain('/es/destinos/atraccion/playa-fluvial/');
        });
    });

    describe('author pages (HOS-375 §6.6)', () => {
        /**
         * Answers `/authors` with `items` and every other entity with an empty
         * page. Matches on the URL rather than call order: the positional
         * `mockImplementationOnce` style used above breaks the moment a fetch
         * is added anywhere in the `Promise.allSettled` array.
         */
        function stubAuthorFetch(items: Array<{ slug: string; updatedAt?: string }>) {
            const fetchMock = vi.fn().mockImplementation((url: string) => {
                const urlStr = String(url);
                if (urlStr.includes('/authors') && urlStr.includes('page=1')) {
                    return Promise.resolve(makeApiResponse(items));
                }
                return Promise.resolve(makeEmptyApiResponse());
            });
            vi.stubGlobal('fetch', fetchMock);
            return fetchMock;
        }

        it('emits one /autores/ entry per locale for an eligible author', async () => {
            stubAuthorFetch([{ slug: 'equipo-hospeda', updatedAt: '2026-08-01T00:00:00.000Z' }]);

            const body = await (await GET({})).text();

            expect(body).toContain('https://hospeda.test/es/autores/equipo-hospeda/');
            expect(body).toContain('https://hospeda.test/en/autores/equipo-hospeda/');
            expect(body).toContain('https://hospeda.test/pt/autores/equipo-hospeda/');
        });

        it('emits the author page exactly once per locale, not once per content item', async () => {
            stubAuthorFetch([{ slug: 'equipo-hospeda' }]);

            const body = await (await GET({})).text();
            const occurrences =
                body.split('<loc>https://hospeda.test/es/autores/equipo-hospeda/<').length - 1;

            expect(occurrences).toBe(1);
        });

        it('carries the author row updatedAt as lastmod', async () => {
            stubAuthorFetch([{ slug: 'laura-vega', updatedAt: '2026-07-16T22:44:34.849Z' }]);

            const body = await (await GET({})).text();
            expect(body).toContain('2026-07-16');
        });

        it('reads authors from /api/v1/public/authors — the endpoint that applies the predicate', async () => {
            // This is the real guard for "excluded authors never appear", and it
            // is deliberately about the URL rather than about filtering output.
            // The §6.5 predicate (system account, published items, bio, avatar)
            // lives behind this endpoint, shared with the page through
            // `evaluateAuthorIndexability`. A test that fed this file an
            // ineligible author and asserted it was dropped would be asserting
            // a filter that MUST NOT exist here — adding one would create the
            // second source of truth §6.6 exists to prevent.
            const fetchMock = stubAuthorFetch([]);

            await GET({});

            const authorCalls = fetchMock.mock.calls
                .map((call) => String(call[0]))
                .filter((url) => url.includes('/authors'));

            expect(authorCalls.length).toBeGreaterThan(0);
            for (const url of authorCalls) {
                expect(url).toContain('/api/v1/public/authors');
                // Mounting under /users would classify the route as
                // browser-private and lose shared caching (T-012).
                expect(url).not.toContain('/public/users');
            }
        });

        it('emits no author entry when the authors fetch fails', async () => {
            // Degrades like every other entity: a broken endpoint costs the
            // author block, never the whole sitemap.
            const fetchMock = vi.fn().mockImplementation((url: string) => {
                if (String(url).includes('/authors')) {
                    return Promise.reject(new Error('Network error'));
                }
                return Promise.resolve(makeEmptyApiResponse());
            });
            vi.stubGlobal('fetch', fetchMock);

            const response = await GET({});
            const body = await response.text();

            expect(response.status).toBe(200);
            expect(body).not.toContain('/autores/');
            expect(body).toContain('</urlset>');
        });

        it('emits no author entry when the endpoint returns an empty list', async () => {
            stubAuthorFetch([]);

            const body = await (await GET({})).text();
            expect(body).not.toContain('/autores/');
        });

        it('skips an item with no slug instead of emitting /autores//', async () => {
            stubAuthorFetch([{ slug: '' }, { slug: 'carmen-silva' }]);

            const body = await (await GET({})).text();

            expect(body).not.toContain('/autores//');
            expect(body).toContain('/es/autores/carmen-silva/');
        });
    });

    // HOS-1869 (AC:6:2): a venue business-line collection enters the sitemap
    // only when its public listing reports at least one result, with the same
    // three locales and hreflang block every other landing carries.
    describe('venue business-line collections (HOS-1869, AC:6:2)', () => {
        function stubCollectionTotals(totals: Readonly<Record<string, number>>) {
            const fetchMock = vi.fn().mockImplementation((url: string) => {
                const parsed = new URL(String(url));
                const businessLine = parsed.searchParams.get('businessLine');
                if (businessLine !== null) {
                    return Promise.resolve(
                        makeApiResponse(
                            Array.from({ length: totals[businessLine] ?? 0 }, (_, index) => ({
                                slug: `venue-${index}`
                            }))
                        )
                    );
                }
                return Promise.resolve(makeEmptyApiResponse());
            });
            vi.stubGlobal('fetch', fetchMock);
            return fetchMock;
        }

        it('emits a populated collection for every locale with its hreflang alternates', async () => {
            const slug = businessLineToUrlSlug({ value: 'nightlife' }).urlSlug;
            stubCollectionTotals({ nightlife: 1, food: 0 });

            const body = await (await GET({})).text();
            const path = `/comer-y-salir/rubro/${slug}/`;

            expect(body).toContain(`https://hospeda.test/es${path}`);
            expect(body).toContain(`https://hospeda.test/en${path}`);
            expect(body).toContain(`https://hospeda.test/pt${path}`);

            for (const [code, prefix] of [
                ['es', '/es'],
                ['en', '/en'],
                ['pt', '/pt']
            ] as const) {
                expect(body).toContain(
                    `<xhtml:link rel="alternate" hreflang="${code}" href="https://hospeda.test${prefix}${path}"`
                );
            }
            expect(body).toContain(
                `<xhtml:link rel="alternate" hreflang="x-default" href="https://hospeda.test/es${path}"`
            );
        });

        it('omits an empty collection (no empty page is ever advertised)', async () => {
            stubCollectionTotals({ nightlife: 0, food: 0 });

            const body = await (await GET({})).text();

            expect(body).not.toContain('/comer-y-salir/rubro/');
        });

        it('emits only the populated line when the other one is empty', async () => {
            const nightSlug = businessLineToUrlSlug({ value: 'nightlife' }).urlSlug;
            const foodSlug = businessLineToUrlSlug({ value: 'food' }).urlSlug;
            stubCollectionTotals({ nightlife: 2, food: 0 });

            const body = await (await GET({})).text();

            expect(body).toContain(`/es/comer-y-salir/rubro/${nightSlug}/`);
            expect(body).not.toContain(`/es/comer-y-salir/rubro/${foodSlug}/`);
        });

        it('keeps the rest of the sitemap valid when every collection fetch fails', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn((url: string) =>
                    String(url).includes('businessLine')
                        ? Promise.reject(new Error('collections down'))
                        : Promise.resolve(makeEmptyApiResponse())
                )
            );

            const response = await GET({});
            const body = await response.text();

            expect(response.status).toBe(200);
            expect(body).toContain('<?xml version="1.0"');
            expect(body).toContain('</urlset>');
            expect(body).not.toContain('/comer-y-salir/rubro/');
            // The general listing and the static facet landings are untouched.
            expect(body).toContain('<loc>https://hospeda.test/es/comer-y-salir/</loc>');
            expect(body).toContain('/eventos/categoria/musica/');
        });
    });

    // HOS-3040: an experience type landing enters the sitemap only when the
    // public experiences list scoped by that type reports at least one result.
    describe('experience type landings (HOS-3040)', () => {
        function stubTypeTotals(totals: Readonly<Record<string, number>>) {
            const fetchMock = vi.fn().mockImplementation((url: string) => {
                const type = new URL(String(url)).searchParams.get('type');
                if (type !== null) {
                    return Promise.resolve(
                        makeApiResponse(
                            Array.from({ length: totals[type] ?? 0 }, (_, index) => ({
                                slug: `experience-${index}`
                            }))
                        )
                    );
                }
                return Promise.resolve(makeEmptyApiResponse());
            });
            vi.stubGlobal('fetch', fetchMock);
            return fetchMock;
        }

        it('emits a populated type for every locale with its hreflang alternates', async () => {
            stubTypeTotals({ EXCURSION: 1 });

            const body = await (await GET({})).text();
            const path = '/experiencias/tipo/excursiones/';

            for (const [code, prefix] of [
                ['es', '/es'],
                ['en', '/en'],
                ['pt', '/pt']
            ] as const) {
                expect(body).toContain(`<loc>https://hospeda.test${prefix}${path}</loc>`);
                expect(body).toContain(
                    `<xhtml:link rel="alternate" hreflang="${code}" href="https://hospeda.test${prefix}${path}"`
                );
            }
            expect(body).toContain(
                `<xhtml:link rel="alternate" hreflang="x-default" href="https://hospeda.test/es${path}"`
            );
        });

        it('emits only the populated type, never an empty one', async () => {
            stubTypeTotals({ EXCURSION: 2, BOAT_TRIP: 0 });

            const body = await (await GET({})).text();

            expect(body).toContain('/es/experiencias/tipo/excursiones/');
            expect(body).not.toContain('/experiencias/tipo/paseos-en-lancha/');
        });

        it('omits every type when none has listings', async () => {
            stubTypeTotals({});

            const body = await (await GET({})).text();

            expect(body).not.toContain('/experiencias/tipo/');
        });

        it('keeps the sitemap valid when every type fetch fails', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn((url: string) =>
                    new URL(String(url)).searchParams.has('type')
                        ? Promise.reject(new Error('types down'))
                        : Promise.resolve(makeEmptyApiResponse())
                )
            );

            const response = await GET({});
            const body = await response.text();

            expect(response.status).toBe(200);
            expect(body).toContain('</urlset>');
            expect(body).not.toContain('/experiencias/tipo/');
        });
    });
});
