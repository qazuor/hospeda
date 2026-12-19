/**
 * @fileoverview
 * Tests for the llms.txt endpoint (src/pages/llms.txt.ts, HOS-3085).
 *
 * The body is generated from the public API: `fetch` is stubbed per path with
 * realistic list payloads (`test/fixtures/llms-api-payloads.ts`) that include
 * items which must NOT appear — a thin destination, a non-public row and a
 * past event.
 *
 * Assertions cover:
 *  - 200 with the H1, blockquote and every llmstxt.org section.
 *  - Real entities, with absolute `/es/` URLs from getSiteUrl().
 *  - Noindex / unpublished / past entities are absent.
 *  - Accommodation type landings with their counts; empty types absent.
 *  - 503 + `no-store` (and no Cache-Tag) when any read fails.
 *  - Cache class + collection tags.
 *  - Noindex hosts get the title only and never call the API.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { LLMS_NOW, LLMS_PAYLOADS, stubLlmsFetch } from '../fixtures/llms-api-payloads';

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getSiteUrl: vi.fn(() => 'https://hospeda.test'),
        getApiUrl: vi.fn(() => 'https://api.hospeda.test'),
        getNoindexHosts: vi.fn(() => undefined)
    };
});

function makeRequest(host: string): Request {
    return new Request('http://localhost/llms.txt', { headers: { host } });
}

async function callIndex(host = 'hospeda.com.ar'): Promise<Response> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(LLMS_NOW);
    const { GET } = await import('../../src/pages/llms.txt.js');
    return GET({ request: makeRequest(host) } as never);
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('llms.txt — indexable host', () => {
    it('answers 200 text/plain with the title, summary and every section', async () => {
        // Arrange
        stubLlmsFetch();

        // Act
        const response = await callIndex();
        const body = await response.text();

        // Assert
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
        expect(body.startsWith('# Hospeda\n\n> Hospeda es la guía')).toBe(true);
        for (const heading of [
            '## Organización',
            '## Destinos',
            '## Alojamientos por tipo',
            '## Eventos próximos',
            '## Guías recientes',
            '## Optional'
        ]) {
            expect(body).toContain(heading);
        }
    });

    it('lists indexable destinations with a two-sentence summary and absolute /es/ URL', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).toContain(
            '- [Colón](https://hospeda.test/es/destinos/colon/): Ciudad termal a orillas del río Uruguay. Playas, termas y el Parque Nacional El Palmar a minutos.'
        );
        expect(body).not.toContain('tercera oración');
    });

    it('omits thin (noindex) and non-public entities', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).not.toContain('pueblo-vacio');
        expect(body).not.toContain('destino-privado');
        expect(body).not.toContain('/alojamientos/tipo/hostel/');
    });

    it('lists populated accommodation type landings with their counts', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).toContain(
            '(https://hospeda.test/es/alojamientos/tipo/cabana/): 2 alojamientos publicados.'
        );
        expect(body).toContain(
            '(https://hospeda.test/es/alojamientos/tipo/hotel/): 1 alojamiento publicado.'
        );
        expect(body).not.toContain('/alojamientos/tipo/casa/');
    });

    it('lists upcoming events with date and place, never past ones', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).toMatch(
            /- \[Fiesta Nacional de la Artesanía\]\(https:\/\/hospeda\.test\/es\/eventos\/fiesta-de-la-artesania\/\): 10.*febrero de 2027, en Parque Quirós, Colón\. Feria de artesanos/
        );
        expect(body).not.toContain('carnaval-2026');
    });

    it('lists recent guides newest first', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body.indexOf('guia-termas')).toBeGreaterThan(-1);
        expect(body.indexOf('guia-termas')).toBeLessThan(body.indexOf('guia-vieja'));
    });

    it('links the organization, sitemap and llms-full.txt', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).toContain('- [Sobre Hospeda](https://hospeda.test/es/nosotros/)');
        expect(body).toContain('info@hospeda.com.ar');
        expect(body).toContain('(https://hospeda.test/llms-full.txt)');
        expect(body).toContain('(https://hospeda.test/sitemap-index.xml)');
    });

    it('never links a locale other than /es/ on the site', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();
        const siteLinks = body.match(/\(https:\/\/hospeda\.test\/[^)]*\)/g) ?? [];

        expect(siteLinks.length).toBeGreaterThan(0);
        for (const link of siteLinks) {
            expect(link).toMatch(
                /^\(https:\/\/hospeda\.test\/(es\/|llms-full\.txt|sitemap-index\.xml)/
            );
        }
    });

    it('carries the catalog cache class and the collection tags it lists', async () => {
        stubLlmsFetch();

        const response = await callIndex();

        expect(response.headers.get('Cache-Control')).toBe(
            'public, s-maxage=3600, stale-while-revalidate=3600'
        );
        expect(response.headers.get('Cache-Tag')?.split(',')).toEqual([
            'test:all',
            'test:site-config',
            'test:list-dest',
            'test:list-accom',
            'test:list-event',
            'test:list-post',
            'test:list-venue',
            'test:list-exp'
        ]);
    });

    it('does not read venues or experiences (index scope)', async () => {
        const fetchMock = stubLlmsFetch();

        await callIndex();
        const paths = fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname);

        expect(paths).not.toContain('/api/v1/public/venues');
        expect(paths).not.toContain('/api/v1/public/experiences');
    });
});

describe('llms.txt — departments (HOS-3154, same predicate as page and sitemap)', () => {
    const DESTINATIONS = '/api/v1/public/destinations';
    const ER = '/argentina/litoral/entre-rios';
    const department = (id: string, slug: string) => ({
        id,
        slug,
        name: slug,
        summary: 'Departamento.',
        destinationType: 'DEPARTMENT',
        path: `${ER}/${slug}`,
        accommodationsCount: 0,
        attractions: []
    });
    const city = (
        id: string,
        slug: string,
        departmentSlug: string,
        accommodationsCount: number
    ) => ({
        id,
        slug,
        name: slug,
        summary: 'Ciudad.',
        destinationType: 'CITY',
        path: `${ER}/${departmentSlug}/${slug}`,
        accommodationsCount,
        attractions: []
    });

    it('lists a department whose child city is indexable and drops one whose cities are thin', async () => {
        // `departamento-colon` is a path prefix of `departamento-colonia`: only
        // the separator keeps colonia's indexable city out of colon's group.
        stubLlmsFetch({
            payloads: {
                ...LLMS_PAYLOADS,
                [DESTINATIONS]: [
                    department('dep1', 'departamento-colon'),
                    department('dep2', 'departamento-colonia'),
                    city('c1', 'ciudad-vacia', 'departamento-colon', 0),
                    city('c2', 'ciudad-llena', 'departamento-colonia', 4)
                ]
            }
        });

        const body = await (await callIndex()).text();

        expect(body).toContain('(https://hospeda.test/es/destinos/departamento-colonia/)');
        expect(body).toContain('(https://hospeda.test/es/destinos/ciudad-llena/)');
        expect(body).not.toContain('/destinos/departamento-colon/');
        expect(body).not.toContain('ciudad-vacia');
    });
});

describe('llms.txt — destination counts (HOS-3085 round 1)', () => {
    const DESTINATIONS = '/api/v1/public/destinations';

    it('keeps a destination indexable only through its events (counted from the events read)', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).toContain('(https://hospeda.test/es/destinos/villa-eventos/)');
    });

    it('drops that destination once no event names it', async () => {
        stubLlmsFetch({
            payloads: {
                ...LLMS_PAYLOADS,
                '/api/v1/public/events': (LLMS_PAYLOADS['/api/v1/public/events'] ?? []).filter(
                    (event) => event.slug !== 'carnaval-2026'
                )
            }
        });

        const body = await (await callIndex()).text();

        expect(body).not.toContain('villa-eventos');
    });

    it.each([
        ['attractions', 'the attractions enrichment failed'],
        ['accommodationsCount', 'the accommodations count is missing']
    ])('answers 503 + no-store when %s is absent (%s), never treating it as zero', async (field) => {
        stubLlmsFetch({
            payloads: {
                ...LLMS_PAYLOADS,
                [DESTINATIONS]: (LLMS_PAYLOADS[DESTINATIONS] ?? []).map((row) => {
                    const { [field]: _dropped, ...rest } = row;
                    return rest;
                })
            }
        });

        const response = await callIndex();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });
});

describe('llms.txt — page contract (Zod)', () => {
    const POSTS = '/api/v1/public/posts';
    const manyPosts = Array.from({ length: 150 }, (_, i) => ({
        slug: `guia-${i}`,
        title: `Guía ${i}`,
        summary: 'Resumen.',
        publishedAt: '2026-06-01T00:00:00.000Z'
    }));

    it('reads every page of a multi-page list', async () => {
        const fetchMock = stubLlmsFetch({ payloads: { ...LLMS_PAYLOADS, [POSTS]: manyPosts } });

        const response = await callIndex();
        const postPages = fetchMock.mock.calls
            .map(([input]) => new URL(String(input)))
            .filter((url) => url.pathname === POSTS)
            .map((url) => url.searchParams.get('page'));

        expect(response.status).toBe(200);
        expect(postPages).toEqual(['1', '2']);
    });

    it('answers 503 when a row in a MIDDLE page breaks the contract', async () => {
        stubLlmsFetch({
            payloads: { ...LLMS_PAYLOADS, [POSTS]: manyPosts },
            mutatePage: ({ path, page, body }) => {
                if (path === POSTS && page === 2) body.data.items[3] = { slug: 42, title: null };
                return body;
            }
        });

        const response = await callIndex();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('answers 503 when the pagination block is missing', async () => {
        stubLlmsFetch({
            mutatePage: ({ path, body }) =>
                path === POSTS ? { success: true, data: { items: body.data.items } } : body
        });

        expect((await callIndex()).status).toBe(503);
    });

    it('answers 503 when a page comes back short of what pagination promised', async () => {
        stubLlmsFetch({
            payloads: { ...LLMS_PAYLOADS, [POSTS]: manyPosts },
            mutatePage: ({ path, page, body }) => {
                if (path === POSTS && page === 2) body.data.items = body.data.items.slice(0, 10);
                return body;
            }
        });

        expect((await callIndex()).status).toBe(503);
    });

    it('answers 503 + no-store when totalPages contradicts total (100 rows, totalPages 0)', async () => {
        stubLlmsFetch({
            payloads: { ...LLMS_PAYLOADS, [POSTS]: manyPosts.slice(0, 100) },
            mutatePage: ({ path, body }) => {
                if (path === POSTS) body.data.pagination.totalPages = 0;
                return body;
            }
        });

        const response = await callIndex();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('answers 503 + no-store when total / totalPages change between pages of one read', async () => {
        // 101 rows: page 1 says total 101 / 2 pages, page 2 says 100 / 1.
        stubLlmsFetch({
            payloads: { ...LLMS_PAYLOADS, [POSTS]: manyPosts.slice(0, 101) },
            mutatePage: ({ path, page, body }) => {
                if (path === POSTS && page === 2) {
                    body.data.pagination.total = 100;
                    body.data.pagination.totalPages = 1;
                }
                return body;
            }
        });

        const response = await callIndex();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('drops an accommodation whose publicationStatus is not PUBLISHED', async () => {
        stubLlmsFetch();

        const body = await (await callIndex()).text();

        expect(body).not.toContain('/alojamientos/tipo/hostel/');
    });
});

describe('llms.txt — API failure', () => {
    it.each([
        '/api/v1/public/destinations',
        '/api/v1/public/accommodations',
        '/api/v1/public/events',
        '/api/v1/public/posts'
    ])('answers 503 + no-store when %s fails', async (failPath) => {
        stubLlmsFetch({ failPath });

        const response = await callIndex();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cache-Tag')).toBeNull();
        expect(await response.text()).not.toContain('## Destinos');
    });

    it('answers 503 when the network itself fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('fetch failed');
            })
        );

        const response = await callIndex();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });
});

describe('llms.txt — noindex host', () => {
    it('returns only the H1 title, noindex, without calling the API', async () => {
        const fetchMock = stubLlmsFetch();

        const response = await callIndex('staging.hospeda.com.ar');
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(body).toBe('# Hospeda\n');
        expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
