// turbo-inputs: package-internal
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CACHE_TAG_COLLECTIONS } from '@repo/cache-tags';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api/client';
import { isResponseDegraded } from '@/lib/cache/response-cache';
import { loadDestinationDiscoveryPage } from '@/lib/listing/destination-discovery-page';
import { resolvePaginationRoute } from '@/lib/listing/listing-pagination';

vi.mock('@/lib/api/client', () => ({ apiClient: { get: vi.fn(), getList: vi.fn() } }));

const cases = [
    { vertical: 'venue', segment: 'comer-y-salir', resource: 'venues' },
    { vertical: 'experience', segment: 'experiencias', resource: 'experiences' }
] as const;
const source = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

describe.each(cases)('destination $vertical discovery', ({ vertical, segment, resource }) => {
    const slug = 'colon';
    const id = '00000000-0000-4000-8000-000000000001';
    const rankingPath = `/api/v1/public/${resource}/destination/${id}/top-rated`;
    const rankedResponse = (data: readonly { readonly slug: string }[]) => ({
        data,
        pagination: { page: 1, pageSize: 10, total: data.length, totalPages: data.length ? 1 : 0 }
    });
    const load = ({
        locale = 'es',
        search = ''
    }: {
        locale?: App.Locals['locale'];
        search?: string;
    } = {}) => {
        const locals = { locale, cacheTags: new Set<string>() } as App.Locals;
        const headers = new Headers();
        const url = new URL(`https://hospeda.test/${locale}/destinos/${slug}/${segment}/${search}`);
        return {
            locals,
            headers,
            listing: loadDestinationDiscoveryPage({ slug, vertical, locals, headers, url })
        };
    };

    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(apiClient.get).mockImplementation(async ({ path }) => ({
            ok: true,
            data: path === rankingPath ? rankedResponse([]) : { id, name: 'Colón' }
        }));
        vi.mocked(apiClient.getList).mockResolvedValue({
            ok: true,
            data: {
                items: [{ id: 'listing', slug: 'listing', name: 'Listing', isFeatured: true }],
                pagination: { page: 2, pageSize: 20, total: 42, totalPages: 3 }
            }
        });
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('uses the public endpoint and a self-canonical page in %s', async (locale) => {
        const basePath = `/${locale}/destinos/${slug}/${segment}/`;
        const { listing, locals, headers } = load({ locale, search: '?page=2' });

        await expect(listing).resolves.toMatchObject({
            kind: 'listing',
            name: 'Colón',
            total: 42,
            page: 2,
            links: {
                canonicalPath: `${basePath}page/2/`,
                prevPath: basePath,
                nextPath: `${basePath}page/3/`
            },
            cards: [{ vertical, data: { name: 'Listing', isFeatured: true } }]
        });
        expect(apiClient.getList).toHaveBeenCalledWith({
            path: `/api/v1/public/${resource}/destination/${id}`,
            params: { page: 2, pageSize: 20 }
        });
        expect(apiClient.get).not.toHaveBeenCalledWith({ path: rankingPath });
        expect(headers.get('Cache-Control')).toContain('s-maxage=');
        expect([...locals.cacheTags]).toEqual(
            expect.arrayContaining([
                expect.stringContaining(CACHE_TAG_COLLECTIONS[vertical]),
                expect.stringContaining('dest-colon')
            ])
        );
    });

    it('loads ranked cards by destination on the first page without changing their API order', async () => {
        const ranked = [
            { slug: 'highest-rated', reviewsCount: 4 },
            { slug: 'next-highest-rated', reviewsCount: 1 }
        ];
        vi.mocked(apiClient.get)
            .mockResolvedValueOnce({ ok: true, data: { id, name: 'Colón' } })
            .mockResolvedValueOnce({ ok: true, data: rankedResponse(ranked) });

        const { listing } = load();

        await expect(listing).resolves.toMatchObject({ kind: 'listing', topRatedItems: ranked });
        expect(apiClient.get).toHaveBeenNthCalledWith(2, { path: rankingPath });
    });

    it.each([
        ['listings without reviews', [{ slug: 'unrated', reviewsCount: 0 }]],
        [
            'a ranking that holds the whole list',
            Array.from({ length: 42 }, (_, i) => ({ slug: `s-${i}`, reviewsCount: 1 }))
        ]
    ])('drops %s', async (_name, items) => {
        vi.mocked(apiClient.get)
            .mockResolvedValueOnce({ ok: true, data: { id, name: 'Colón' } })
            .mockResolvedValueOnce({ ok: true, data: rankedResponse(items) });

        const { listing } = load();

        await expect(listing).resolves.toMatchObject({ kind: 'listing', topRatedItems: [] });
    });

    it('keeps a successful empty ranking cacheable', async () => {
        const { listing, headers, locals } = load();

        await expect(listing).resolves.toMatchObject({ kind: 'listing', topRatedItems: [] });
        expect(headers.get('Cache-Control')).toContain('s-maxage=');
        expect(isResponseDegraded({ locals })).toBe(false);
    });

    it('omits an unavailable ranking without losing the grid or caching the partial response', async () => {
        vi.mocked(apiClient.get)
            .mockResolvedValueOnce({ ok: true, data: { id, name: 'Colón' } })
            .mockResolvedValueOnce({
                ok: false,
                error: { code: 'INTERNAL_ERROR', message: 'Unavailable' }
            });

        const { listing, locals } = load();

        await expect(listing).resolves.toMatchObject({
            kind: 'listing',
            topRatedItems: [],
            cards: [{ data: { name: 'Listing' } }],
            error: null
        });
        expect(isResponseDegraded({ locals })).toBe(true);
    });

    it('404s beyond the last page without declaring shared cache', async () => {
        const { listing, headers } = load({ search: '?page=4' });

        await expect(listing).resolves.toEqual({ kind: 'not-found' });
        expect(headers.has('Cache-Control')).toBe(false);
    });

    it('does not fetch listings for an unknown destination', async () => {
        vi.mocked(apiClient.get).mockResolvedValueOnce({
            ok: false,
            error: { code: 'NOT_FOUND', message: 'Not found' }
        });
        const { listing } = load();

        await expect(listing).resolves.toEqual({ kind: 'not-found' });
        expect(apiClient.getList).not.toHaveBeenCalled();
        expect(apiClient.get).toHaveBeenCalledTimes(1);
    });

    it('distinguishes an empty first page from an unavailable API', async () => {
        vi.mocked(apiClient.getList)
            .mockResolvedValueOnce({
                ok: true,
                data: { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }
            })
            .mockResolvedValueOnce({
                ok: false,
                error: { code: 'INTERNAL_ERROR', message: 'Unavailable' }
            });
        const empty = load();
        const unavailable = load();

        await expect(empty.listing).resolves.toMatchObject({
            kind: 'listing',
            cards: [],
            error: null
        });
        await expect(unavailable.listing).resolves.toMatchObject({
            kind: 'listing',
            cards: [],
            error: { message: 'Unavailable' }
        });
        expect(unavailable.headers.get('Cache-Control') ?? '').not.toContain('s-maxage=');
    });

    it('demotes an entitlement-degraded listing and excludes arbitrary query parameters from edge cache', async () => {
        vi.mocked(apiClient.getList).mockResolvedValueOnce({
            ok: true,
            degraded: true,
            data: { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }
        });
        const degraded = load();
        const filtered = load({ search: '?page=2&other=1' });

        await Promise.all([degraded.listing, filtered.listing]);
        expect(isResponseDegraded({ locals: degraded.locals })).toBe(true);
        expect(filtered.headers.get('Cache-Control') ?? '').not.toContain('s-maxage=');
    });

    it('wires both route files to the listing and standard pagination behavior', () => {
        const route = `pages/[lang]/destinos/[slug]/${segment}`;
        const basePath = `/pt/destinos/${slug}/${segment}/`;

        expect(source(`${route}/index.astro`)).toContain(`vertical: '${vertical}'`);
        expect(source(`${route}/index.astro`)).toContain(
            '<DestinationDiscoveryListing listing={listing}'
        );
        expect(source(`${route}/page/[page].astro`)).toContain('return handlePaginationRoute(');
        expect(resolvePaginationRoute({ pageParam: '1', basePath, search: '' })).toEqual({
            kind: 'redirect',
            location: basePath,
            status: 301
        });
        expect(resolvePaginationRoute({ pageParam: '2', basePath, search: '?page=9' })).toEqual({
            kind: 'rewrite',
            target: `${basePath}?page=2`
        });
        expect(resolvePaginationRoute({ pageParam: '02', basePath, search: '' })).toEqual({
            kind: 'not-found'
        });
    });

    it('mounts the ranking above the grid in the destination listing', () => {
        const page = source(`pages/[lang]/destinos/[slug]/${segment}/index.astro`);
        const view = source('components/destination/DestinationDiscoveryListing.astro');

        expect(page).toContain('<DestinationDiscoveryListing listing={listing} />');
        expect(view).toMatch(
            /<ListingPageHeader[^>]*\/>\s*<TopRatedListings vertical=\{vertical\} items=\{topRatedItems\} locale=\{locale\} \/>[\s\S]*?<div class="discovery-listing__grid">/
        );
    });
});

describe('destination listing and previews', () => {
    it('uses the shared metadata, breadcrumb JSON-LD adapter and existing cards', () => {
        const listing = source('components/destination/DestinationDiscoveryListing.astro');
        const card = source('components/shared/cards/DiscoveryListingCard.astro');

        expect(listing).toContain('title={heading} description={description} {...links}');
        expect(listing).toContain('canonicalPath={links.canonicalPath}');
        expect(listing).toContain('<Pagination');
        expect(card).toContain('<VenueCard data={card.data}');
        expect(card).toContain('<ExperienceCard data={card.data}');
    });

    it('renders only populated previews, with links to their destination subpages', () => {
        const detail = source('pages/[lang]/destinos/[...path].astro');

        expect(detail).toContain("const discoveryVerticals = ['venue', 'experience']");
        expect(detail).toContain(
            'discoveryPreviews.map(({ vertical, cards }) => cards.length > 0 && ('
        );
        expect(detail).toContain('path: destinationDiscoveryPath({ slug, vertical })');
    });
});
