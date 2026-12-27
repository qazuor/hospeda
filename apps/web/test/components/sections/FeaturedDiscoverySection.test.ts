// turbo-inputs: package-internal
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api/client';
import { listHomeDiscovery, resolveHomeDiscoveryTitle } from '@/lib/api/discovery-listings';
import { createTranslations } from '@/lib/i18n';

vi.mock('@/lib/api/client', () => ({ apiClient: { getList: vi.fn() } }));

const getList = vi.mocked(apiClient.getList);
const featured = { id: 'paid', name: 'Paid listing', isFeatured: true, reviewsCount: 0 };
const rated = { id: 'rated', name: 'Rated listing', isFeatured: false, reviewsCount: 2 };
const unrated = { id: 'unrated', name: 'Unrated listing', isFeatured: false, reviewsCount: 0 };
const failure = { ok: false, error: { code: 'NETWORK_ERROR', message: 'Offline' } } as const;

function page({
    items,
    degraded
}: {
    readonly items: readonly object[];
    readonly degraded?: true;
}) {
    return {
        ok: true as const,
        data: {
            items: [...items],
            pagination: { page: 1, pageSize: 8, total: items.length, totalPages: 1 }
        },
        ...(degraded && { degraded })
    };
}

describe.each([
    ['venue', 'venues'],
    ['experience', 'experiences']
] as const)('home discovery: %s', (vertical, resource) => {
    const path = `/api/v1/public/${resource}`;
    const input = { vertical, pageSize: 8, locale: 'en' } as const;

    beforeEach(() => vi.resetAllMocks());

    it('renders only paid cards from a mixed page, even when there is room for more', async () => {
        getList.mockResolvedValueOnce(page({ items: [featured, rated, unrated] }));

        const result = await listHomeDiscovery(input);

        expect(result).toMatchObject({
            ok: true,
            data: {
                mode: 'featured',
                cards: [{ vertical, data: { id: 'paid', isFeatured: true } }]
            }
        });
        expect(getList).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                path,
                params: { pageSize: 8, sortBy: 'averageRating', sortOrder: 'desc' }
            })
        );
    });

    it('preserves global rating order and excludes cards with no approved reviews', async () => {
        const best = { ...rated, id: 'best', averageRating: 5 };
        getList.mockResolvedValueOnce(
            page({ items: [best, { ...rated, averageRating: 4 }, unrated] })
        );

        const result = await listHomeDiscovery(input);

        expect(result).toMatchObject({
            ok: true,
            data: {
                mode: 'topRated',
                cards: [
                    { data: { id: 'best', isFeatured: false } },
                    { data: { id: 'rated', isFeatured: false } }
                ]
            }
        });
        expect(getList).toHaveBeenCalledOnce();
    });

    it('uses the date-ordered page when no listing is featured or reviewed', async () => {
        const newest = { ...unrated, id: 'newest' };
        getList
            .mockResolvedValueOnce(page({ items: [unrated, newest] }))
            .mockResolvedValueOnce(page({ items: [newest, unrated] }));

        const result = await listHomeDiscovery(input);

        expect(getList).toHaveBeenCalledTimes(2);
        expect(getList).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                path,
                params: { pageSize: 8, sortBy: 'createdAt', sortOrder: 'desc' }
            })
        );
        expect(result).toMatchObject({
            ok: true,
            data: {
                mode: 'newest',
                cards: [
                    { data: { id: 'newest', isFeatured: false } },
                    { data: { id: 'unrated', isFeatured: false } }
                ]
            }
        });
    });

    it('keeps paid cards out of the date-based fallback if featuring changes between reads', async () => {
        getList
            .mockResolvedValueOnce(page({ items: [unrated] }))
            .mockResolvedValueOnce(page({ items: [featured, unrated] }));

        const result = await listHomeDiscovery(input);

        expect(result).toMatchObject({
            ok: true,
            data: { mode: 'featured', cards: [{ data: { id: 'paid', isFeatured: true } }] }
        });
    });

    it('omits the section when no published listings are returned', async () => {
        getList.mockResolvedValueOnce(page({ items: [] }));

        await expect(listHomeDiscovery(input)).resolves.toEqual({ ok: true, data: undefined });
        expect(getList).toHaveBeenCalledOnce();
    });

    it('does not mistake an API failure for an empty list', async () => {
        getList.mockResolvedValueOnce(failure);

        await expect(listHomeDiscovery(input)).resolves.toEqual(failure);
        expect(getList).toHaveBeenCalledOnce();
    });

    it('propagates a failed date-ordered read to the home cache policy', async () => {
        getList.mockResolvedValueOnce(page({ items: [unrated] })).mockResolvedValueOnce(failure);

        await expect(listHomeDiscovery(input)).resolves.toEqual(failure);
    });

    it('preserves the degraded flag on a successful API payload', async () => {
        getList.mockResolvedValueOnce(page({ items: [unrated], degraded: true }));

        await expect(listHomeDiscovery(input)).resolves.toEqual({
            ok: true,
            data: undefined,
            degraded: true
        });
        expect(getList).toHaveBeenCalledOnce();
    });
});

it('mounts each section only with a selection and uses a distinct heading for organic cards', () => {
    const section = readFileSync(
        resolve(__dirname, '../../../src/components/sections/FeaturedDiscoverySection.astro'),
        'utf8'
    );
    const home = readFileSync(resolve(__dirname, '../../../src/pages/[lang]/index.astro'), 'utf8');

    expect(home).toMatch(
        /\{venueDiscovery && <FeaturedDiscoverySection[^>]+vertical="venue"[^>]+selection=\{venueDiscovery\}/
    );
    expect(home).toMatch(
        /\{experienceDiscovery && <FeaturedDiscoverySection[^>]+vertical="experience"[^>]+selection=\{experienceDiscovery\}/
    );
    expect(section).toContain('const title = resolveHomeDiscoveryTitle({ vertical, mode, t });');
    expect(section).toMatch(/<SectionHeader[^>]+title=\{title\}/);
});

it.each([
    ['venue', 'topRated', 'Locales mejor puntuados'],
    ['venue', 'newest', 'Nuevos locales en Hospeda'],
    ['experience', 'topRated', 'Experiencias mejor puntuadas'],
    ['experience', 'newest', 'Nuevas experiencias en Hospeda']
] as const)('P-213 names what an organic %s block lists (%s)', (vertical, mode, expected) => {
    const { t } = createTranslations('es');

    expect(resolveHomeDiscoveryTitle({ vertical, mode, t })).toBe(expected);
});

it('marks the home response degraded when either discovery read fails or is degraded', () => {
    const home = readFileSync(resolve(__dirname, '../../../src/pages/[lang]/index.astro'), 'utf8');

    expect(home).toMatch(
        /!venuesResult\.ok \|\| !experiencesResult\.ok\) \{\s*markResponseDegraded\(/
    );
    expect(home).toMatch(
        /markResponseDegradedFromApi\(\{[^}]*results: \[venuesResult, experiencesResult\]/
    );
});
