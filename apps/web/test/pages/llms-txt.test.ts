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
import { LLMS_NOW, stubLlmsFetch } from '../fixtures/llms-api-payloads';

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
            'test:list-post'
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
