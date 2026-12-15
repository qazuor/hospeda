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
        vi.mocked(apiClient.get).mockResolvedValue({ ok: true, data: { id, name: 'Colón' } });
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
        expect(headers.get('Cache-Control')).toContain('s-maxage=');
        expect([...locals.cacheTags]).toEqual(
            expect.arrayContaining([
                expect.stringContaining(CACHE_TAG_COLLECTIONS[vertical]),
                expect.stringContaining('dest-colon')
            ])
        );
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
