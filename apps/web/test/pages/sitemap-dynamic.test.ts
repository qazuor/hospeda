import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOMMODATION_TYPE_SLUG_BY_ENUM } from '../../src/lib/facet-slugs';
import { GET as child } from '../../src/pages/sitemap-[kind].xml';
import { GET as aggregate } from '../../src/pages/sitemap-dynamic.xml';

vi.mock('../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.hospeda.test',
    getSiteUrl: () => 'https://hospeda.test/',
    getCloudflareCacheTagEnvironment: () => 'test',
    isLoggingEnabled: () => false
}));
const { discover } = vi.hoisted(() => ({ discover: vi.fn() }));
vi.mock('../../src/lib/events/annual-agenda', () => ({
    annualAgendaPath: ({ year }: { year: number }) => `/eventos/agenda/${year}/`,
    discoverAgendaYears: discover
}));

function list(items: readonly object[], total = items.length, totalPages = total > 0 ? 1 : 0) {
    return Response.json({ success: true, data: { items, pagination: { total, totalPages } } });
}

function mockCatalog(read: (resource: string, params: URLSearchParams) => Response | undefined) {
    const fetch = vi.fn(async (target: string) => {
        const url = new URL(target);
        expect(url.searchParams.has('status')).toBe(false);
        expect(Number(url.searchParams.get('pageSize'))).toBeLessThanOrEqual(100);
        return read(url.pathname.split('/').at(-1) ?? '', url.searchParams) ?? list([]);
    });
    vi.stubGlobal('fetch', fetch);
    discover.mockResolvedValue({ years: [2026], degraded: false });
    return fetch;
}

const context = (kind?: string) => ({ params: { kind } }) as Parameters<typeof child>[0];
const url = (path: string, locale = 'es') => `<loc>https://hospeda.test/${locale}${path}</loc>`;
const entryFor = (xml: string, path: string) =>
    xml.match(/<url>[\s\S]*?<\/url>/g)?.find((entry) => entry.includes(url(path))) ?? '';

afterEach(() => vi.unstubAllGlobals());

describe('Dynamic sitemaps', () => {
    it('includes an accommodation type in all languages exactly when its page is indexable', async () => {
        const types = Object.entries(ACCOMMODATION_TYPE_SLUG_BY_ENUM);
        const items = types.flatMap(([type, slug], index) =>
            index % 2 ? [{ slug: `stay-${slug}`, type }] : []
        );
        mockCatalog((resource) => (resource === 'accommodations' ? list(items) : undefined));
        const source = readFileSync(
            new URL('../../src/pages/[lang]/alojamientos/tipo/[type]/index.astro', import.meta.url),
            'utf8'
        );

        const response = await child(context('accommodations'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        expect(source).toContain('const noindex = !isListingIndexable({ fetchOk, total });');
        expect(source).toMatch(/<ListingLayout[^>]*noindex=\{noindex\}/);
        for (const [type, slug] of types) {
            const pageIndexable = items.some((item) => item.type === type);
            for (const locale of ['es', 'en', 'pt']) {
                expect(xml.includes(url(`/alojamientos/tipo/${slug}/`, locale))).toBe(
                    pageIndexable
                );
            }
        }
    });

    it('matches the three location listing pages for populated and empty destinations', async () => {
        const destinations = [
            { id: 'town-1', slug: 'populated' },
            { id: 'town-2', slug: 'empty' }
        ];
        const rows: Record<string, readonly object[]> = {
            destinations,
            accommodations: [{ slug: 'stay', destinationId: 'town-1' }],
            events: [{ slug: 'show', location: { destinationId: 'town-1' } }],
            'event-locations': [
                { slug: 'hall', destinationId: 'town-1' },
                { slug: 'empty-hall', destinationId: 'town-2' }
            ]
        };
        mockCatalog((resource) => list(rows[resource] ?? []));

        const response = await aggregate(context());
        const xml = await response.text();

        expect(response.status).toBe(200);
        for (const [source, populated, empty] of [
            [
                'destinos/[slug]/alojamientos/index.astro',
                '/destinos/populated/alojamientos/',
                '/destinos/empty/alojamientos/'
            ],
            [
                'destinos/[slug]/eventos/index.astro',
                '/destinos/populated/eventos/',
                '/destinos/empty/eventos/'
            ],
            ['eventos/en/[slug]/index.astro', '/eventos/en/hall/', '/eventos/en/empty-hall/']
        ]) {
            const page = readFileSync(
                new URL(`../../src/pages/[lang]/${source}`, import.meta.url),
                'utf8'
            );
            expect(page).toContain('noindex={!isListingIndexable({ fetchOk, total })}');
            expect(page).toMatch(/description=\{t\('[\w.]+MetaDescription'/);
            for (const locale of ['es', 'en', 'pt']) {
                expect(xml).toContain(url(populated, locale));
                expect(xml).not.toContain(url(empty, locale));
            }
        }
        expect(xml).toContain(url('/eventos/agenda/2026/'));
    });

    it('uses the latest real timestamp per listing and never invents a date', async () => {
        mockCatalog((resource) =>
            resource === 'accommodations'
                ? list([
                      { slug: 'older', type: 'HOTEL', updatedAt: '2026-02-01T10:00:00Z' },
                      { slug: 'newer', type: 'HOTEL', updatedAt: '2026-02-01T08:00:00-03:00' },
                      { slug: 'undated', type: 'HOTEL', updatedAt: '2026-12-15' }
                  ])
                : undefined
        );

        const xml = await (await child(context('accommodations'))).text();

        expect(entryFor(xml, '/alojamientos/')).toContain(
            '<lastmod>2026-02-01T11:00:00.000Z</lastmod>'
        );
        expect(
            entryFor(xml, `/alojamientos/tipo/${ACCOMMODATION_TYPE_SLUG_BY_ENUM.HOTEL}/`)
        ).toContain('<lastmod>2026-02-01T11:00:00.000Z</lastmod>');
        const undated = entryFor(xml, '/alojamientos/undated/');
        expect(undated).toContain(url('/alojamientos/undated/'));
        expect(undated).not.toContain('<lastmod>');
    });

    it.each([
        ['accommodations', 'alojamientos'],
        ['destinations', 'destinos'],
        ['experiences', 'experiencias'],
        ['venues', 'comer-y-salir']
    ])('emits at most ten unique, escaped image URLs per %s detail', async (kind, path) => {
        const featured = '/images/cover.jpg?a=1&b=2';
        mockCatalog((resource, params) =>
            resource === kind && !params.has('businessLine')
                ? list([
                      {
                          slug: 'listing',
                          accommodationsCount: 1,
                          media: {
                              featuredImage: { url: featured },
                              gallery: [
                                  featured,
                                  'javascript:invalid',
                                  ...Array.from({ length: 12 }, (_, i) => ({
                                      url: `/images/${i}.jpg`
                                  }))
                              ]
                          }
                      }
                  ])
                : undefined
        );

        const response = await child(context(kind));
        const xml = await response.text();
        const entry = entryFor(xml, `/${path}/listing/`);

        expect(response.status).toBe(200);
        expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
        expect(entry.match(/<image:image>/g)).toHaveLength(10);
        expect(entry).toContain(
            '<image:loc>https://hospeda.test/images/cover.jpg?a=1&amp;b=2</image:loc>'
        );
        expect(entry).not.toContain('javascript:');
        expect(entry).not.toContain('/images/9.jpg');
    });

    it('emits the complete result, including the second page, with purge tags', async () => {
        mockCatalog((resource, params) =>
            resource === 'posts'
                ? list([{ slug: params.get('page') === '1' ? 'first' : 'second' }], 2, 2)
                : undefined
        );

        const response = await child(context('posts'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('application/xml; charset=utf-8');
        expect(response.headers.get('Cache-Control')).toBe(
            'public, max-age=86400, stale-while-revalidate=86400'
        );
        expect(response.headers.get('Cache-Tag')).toContain('test:list-post');
        expect(xml).toContain(url('/publicaciones/first/'));
        expect(xml).toContain(url('/publicaciones/second/'));
        expect(xml).not.toContain(url('/alojamientos/'));
    });

    it.each([
        ['http', () => new Response(null, { status: 502 })],
        [
            'network',
            () => {
                throw new Error('Offline');
            }
        ],
        ['schema', () => Response.json({ success: true, data: {} })],
        ['json', () => new Response('<html>not JSON</html>')],
        ['api envelope', () => Response.json({ success: false })],
        ['truncated pagination', () => list([], 2, 2)],
        ['degraded 200', () => Response.json({}, { headers: { 'Cache-Control': 'no-store' } })]
    ] as const)('fails closed on %s failure on page 2, even when page 1 succeeded', async (_name, fail) => {
        mockCatalog((resource, params) =>
            resource === 'posts'
                ? params.get('page') === '1'
                    ? list([{ slug: 'first' }], 2, 2)
                    : fail()
                : undefined
        );

        for (const response of [await child(context('posts')), await aggregate(context())]) {
            expect(response.status).toBe(503);
            expect(response.headers.get('Cache-Control')).toBe('no-store');
            expect(response.headers.get('Cache-Tag')).toBeNull();
            expect(await response.text()).not.toContain('<urlset');
        }
    });

    it('fails closed for a failed venue collection or degraded agenda', async () => {
        mockCatalog((resource, params) =>
            resource === 'venues' && params.has('businessLine')
                ? new Response(null, { status: 500 })
                : undefined
        );
        discover.mockResolvedValue({ years: [2026], degraded: true });

        expect((await child(context('venues'))).status).toBe(503);
        expect((await child(context('events'))).status).toBe(503);
        expect((await child(context('posts'))).status).toBe(200);
    });

    it('uses the epoch date bound only for event details', async () => {
        const fetch = mockCatalog(() => undefined);

        const response = await child(context('events'));
        const eventQueries = fetch.mock.calls
            .map(([target]) => new URL(target))
            .filter(({ pathname }) => pathname === '/api/v1/public/events')
            .map(({ searchParams }) => Object.fromEntries(searchParams));

        expect(response.status).toBe(200);
        expect(eventQueries).toHaveLength(2);
        expect(eventQueries).toContainEqual({ page: '1', pageSize: '100' });
        expect(eventQueries).toContainEqual({
            startDateAfter: '1970-01-01T00:00:00.000Z',
            page: '1',
            pageSize: '100'
        });
    });

    it('includes a past event detail without counting it in upcoming listings', async () => {
        mockCatalog((resource, params) => {
            if (resource === 'destinations') return list([{ id: 'town', slug: 'past-town' }]);
            if (resource === 'event-locations') {
                return list([{ destinationId: 'town', slug: 'past-hall' }]);
            }
            if (resource !== 'events' || !params.has('startDateAfter')) return undefined;
            return list([
                {
                    slug: 'past',
                    date: { start: '2020-01-01T00:00:00Z' },
                    updatedAt: '2020-01-02T00:00:00Z',
                    location: { destinationId: 'town' },
                    category: 'MUSIC'
                }
            ]);
        });

        const response = await child(context('events'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        expect(xml).toContain(url('/eventos/past/'));
        expect(xml).not.toContain(url('/destinos/past-town/eventos/'));
        expect(xml).not.toContain(url('/eventos/en/past-hall/'));
        // The category page counts only what the default events read returns; a
        // past-only category is noindex there, so it must not be listed.
        expect(xml).not.toContain(url('/eventos/categoria/musica/'));
    });

    it('indexes a department with an indexable child city and drops a childless one (HOS-3154)', async () => {
        const destinations = [
            {
                id: 'dept-colon',
                slug: 'departamento-colon',
                destinationType: 'DEPARTMENT',
                path: '/argentina/litoral/entre-rios/departamento-colon',
                accommodationsCount: 0,
                attractions: [],
                eventsCount: 0
            },
            {
                // A path prefix of `departamento-colon`: only the separator keeps
                // colon's indexable city out of this empty department.
                id: 'dept-colo',
                slug: 'departamento-colo',
                destinationType: 'DEPARTMENT',
                path: '/argentina/litoral/entre-rios/departamento-colo',
                accommodationsCount: 0,
                attractions: [],
                eventsCount: 0
            },
            {
                id: 'city-colon',
                slug: 'colon',
                destinationType: 'CITY',
                path: '/argentina/litoral/entre-rios/departamento-colon/colon',
                accommodationsCount: 12,
                attractions: [],
                eventsCount: 0
            }
        ];
        mockCatalog((resource) => (resource === 'destinations' ? list(destinations) : undefined));

        const response = await child(context('destinations'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        for (const locale of ['es', 'en', 'pt']) {
            expect(xml).toContain(url('/destinos/departamento-colon/', locale));
            expect(xml).toContain(url('/destinos/colon/', locale));
            expect(xml).not.toContain(url('/destinos/departamento-colo/', locale));
        }
    });

    it('leaves out a superseded edition and keeps a past event without a successor', async () => {
        mockCatalog((resource, params) => {
            if (resource !== 'events' || !params.has('startDateAfter')) return undefined;
            return list([
                {
                    id: '00000000-0000-4000-8000-000000002025',
                    slug: 'fiesta-2025',
                    date: { start: '2025-02-01T00:00:00Z' },
                    successor: {
                        id: '00000000-0000-4000-8000-000000002026',
                        slug: 'fiesta-2026'
                    }
                },
                {
                    id: '00000000-0000-4000-8000-000000002020',
                    slug: 'fiesta-2020',
                    date: { start: '2020-02-01T00:00:00Z' }
                },
                {
                    id: '00000000-0000-4000-8000-000000002026',
                    slug: 'fiesta-2026',
                    date: { start: '2026-02-01T00:00:00Z' }
                }
            ]);
        });

        const response = await child(context('events'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        for (const locale of ['es', 'en', 'pt']) {
            expect(xml).not.toContain(url('/eventos/fiesta-2025/', locale));
        }
        expect(xml).toContain(url('/eventos/fiesta-2020/'));
        expect(xml).toContain(url('/eventos/fiesta-2026/'));
    });

    it('lists an event category only when it has events, matching its noindex page', async () => {
        mockCatalog((resource, params) => {
            if (resource !== 'events' || params.has('startDateAfter')) return undefined;
            return list([{ slug: 'recital', category: 'MUSIC' }]);
        });
        const source = readFileSync(
            new URL(
                '../../src/pages/[lang]/eventos/categoria/[category]/index.astro',
                import.meta.url
            ),
            'utf8'
        );

        const response = await child(context('events'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        expect(source).toContain('const noindex = result.ok && total === 0;');
        for (const locale of ['es', 'en', 'pt']) {
            expect(xml).toContain(url('/eventos/categoria/musica/', locale));
            expect(xml).not.toContain(url('/eventos/categoria/teatro/', locale));
        }
    });

    it('serves the partners sitemap when the list returns object types', async () => {
        mockCatalog((resource) =>
            resource === 'partners'
                ? list([
                      {
                          id: '6d70477d-618f-4b6e-a04c-8cabc0543f72',
                          slug: 'smoke-1115-b-gold',
                          description: 'Gold partner',
                          hasPublicPage: true,
                          type: { slug: 'business', name: 'Comercio', nameI18n: { es: 'Comercio' } }
                      }
                  ])
                : undefined
        );

        const response = await child(context('partners'));
        const xml = await response.text();

        expect(response.status).toBe(200);
        expect(xml).toContain(url('/partners/smoke-1115-b-gold/'));
    });
});
