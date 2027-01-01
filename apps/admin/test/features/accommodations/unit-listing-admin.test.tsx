/**
 * AC-19.1 and AC-19.6 (HOS-4047): the panel tells common listings, complexes and hotels apart,
 * and shows the price and capacity of the last two without letting anyone edit them.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEntityApi } from '@/components/entity-list/api/createEntityApi';
import { extractActiveFilters } from '@/components/entity-list/filters/filter-utils';
import { computeScore } from '@/components/quality-score/compute-score';
import { renderCellByType } from '@/components/table/DataTable';
import { AccommodationQualityScore } from '@/features/accommodations/components/AccommodationQualityScore';
import { createAccommodationConsolidatedConfig } from '@/features/accommodations/config/accommodation-consolidated.config';
import { createAccommodationsColumns } from '@/features/accommodations/config/accommodations.columns';
import { accommodationsConfig } from '@/features/accommodations/config/accommodations.config';
import { createAccommodationSignals } from '@/features/accommodations/config/score-signals';
import { accommodationQueryKeys } from '@/features/accommodations/hooks/accommodationQueryKeys';
import { useUpdateAccommodationMutation } from '@/features/accommodations/hooks/useAccommodationQuery';
import { Route } from '@/routes/_authed/catalogo/alojamientos/$id_.pricing';
import { mockAccommodation } from '../../fixtures/accommodation.fixture';
import { renderQualityScore } from '../../helpers/render-quality-score';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi
}));
vi.mock('@/features/accommodations/components/AccommodationSubTabLayout', () => ({
    AccommodationSubTabLayout: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => false, isLoading: false })
}));

const ID = '550e8400-e29b-41d4-a716-446655440000';
const CALCULATED = 'admin-pages.accommodations.pricing.calculated';
const { apiEndpoint, filterBarConfig, listItemSchema } = accommodationsConfig;

/** What the API answers for each category: a common listing carries no unit field. */
const COMMON = {
    ...mockAccommodation,
    id: ID,
    ownerId: '550e8400-e29b-41d4-a716-446655440001',
    destinationId: '550e8400-e29b-41d4-a716-446655440002',
    price: { price: 30_000, currency: 'ARS' }
};
const COMPLEX = {
    ...COMMON,
    price: { price: 50_000, currency: 'ARS' },
    extraInfo: { capacity: 6, bedrooms: 2, bathrooms: 1 },
    family: 'COMPLEX',
    unitNoun: 'CABIN',
    unitCount: 12
};
const HOTEL = { ...COMMON, family: 'HOTEL', unitNoun: 'ROOM', unitCount: 0 };

function answer(data: unknown) {
    fetchApi.mockResolvedValue({ data: { success: true, data }, status: 200 });
}

function createClient() {
    return new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
}

beforeEach(() => fetchApi.mockReset());

describe('accommodation list (AC-19.1)', () => {
    async function listFor(searchParams: Record<string, unknown>, items: readonly unknown[] = []) {
        if (!filterBarConfig) throw new Error('The accommodation list must declare filters');
        answer({
            items,
            pagination: {
                page: 1,
                pageSize: 20,
                total: items.length,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false
            }
        });
        const { data } = await createEntityApi({
            endpoint: apiEndpoint,
            itemSchema: listItemSchema,
            filterBarConfig
        }).getEntities({
            page: 1,
            pageSize: 20,
            filters: extractActiveFilters({ searchParams, filterBarConfig })
        });
        const { path } = fetchApi.mock.calls.at(-1)?.[0] as { path: string };
        return { data, query: new URL(`http://localhost${path}`).searchParams };
    }

    it('should offer the three categories and send the chosen one', async () => {
        const filter = filterBarConfig?.filters.find(({ paramKey }) => paramKey === 'family');
        expect(filter?.type === 'select' && filter.options.map(({ value }) => value)).toEqual([
            'SINGLE',
            'COMPLEX',
            'HOTEL'
        ]);

        expect((await listFor({ family: 'COMPLEX' })).query.get('family')).toBe('COMPLEX');
        expect((await listFor({})).query.has('family')).toBe(false);
    });

    it.each([
        ['a common listing', COMMON, 'admin-filters.accommodationFamily.single', '—'],
        ['a complex', COMPLEX, 'admin-filters.accommodationFamily.complex', '12'],
        ['a hotel', HOTEL, 'admin-filters.accommodationFamily.hotel', '0']
    ])('should show the category and the units of %s', async (_name, item, category, units) => {
        const [row] = (await listFor({}, [item])).data;
        if (!row) throw new Error('The list dropped the item');

        const columns = createAccommodationsColumns((key) => key);
        const text = (id: 'family' | 'unitCount') => {
            const column = columns.find((candidate) => candidate.id === id);
            if (!column) throw new Error(`Missing column ${id}`);
            const { container, unmount } = render(
                renderCellByType({ ...column, accessorKey: id }, row[id], row)
            );
            const content = container.textContent;
            unmount();
            return content;
        };

        expect(text('family')).toBe(category);
        expect(text('unitCount')).toBe(units);
    });
});

describe('price and capacity (AC-19.6)', () => {
    async function openPricing(accommodation: Record<string, unknown>) {
        answer(accommodation);
        Object.assign(Route, { useParams: () => ({ id: ID }) });
        const Page = Route.options.component as ComponentType;
        const view = render(
            <QueryClientProvider client={createClient()}>
                <Page />
            </QueryClientProvider>
        );
        await waitFor(() => expect(view.container.querySelector('.animate-pulse')).toBeNull());
        return view;
    }

    const shownIn = (id: string) => {
        const row = screen.getByText(`${CALCULATED}.${id}`).parentElement;
        if (!row) throw new Error(`Missing row ${id}`);
        return within(row).getByRole('definition').textContent;
    };

    it('should show the calculated values of a complex, with nothing to edit', async () => {
        const { container } = await openPricing(COMPLEX);

        expect(screen.getByText(`${CALCULATED}.note`)).toBeInTheDocument();
        expect(shownIn('from')).toContain('50.000');
        expect(shownIn('units')).toBe('12 accommodation-units.unit_noun.CABIN.plural');
        expect(shownIn('capacity')).toBe('6');
        expect(shownIn('bedrooms')).toBe('2');
        expect(shownIn('bathrooms')).toBe('1');
        expect(shownIn('beds')).toBe('—');
        expect(
            container.querySelectorAll('input, select, textarea, button, [contenteditable]')
        ).toHaveLength(0);
        // Where they are changed: the tab of the units (HOS-4044).
        expect(screen.getByRole('link', { name: `${CALCULATED}.editUnits` })).toHaveAttribute(
            'href',
            '/catalogo/alojamientos/$id/units'
        );
    });

    it('should say that they are calculated even when no unit gives a price yet', async () => {
        await openPricing({ ...HOTEL, price: null, extraInfo: {} });

        expect(screen.getByText(`${CALCULATED}.note`)).toBeInTheDocument();
        expect(shownIn('from')).toBe('—');
        expect(screen.queryByText('admin-pages.accommodations.pricing.noData')).toBeNull();
    });

    it.each([
        ['without a category', COMMON],
        ['SINGLE', { ...COMMON, family: 'SINGLE', unitNoun: null }]
    ])('should keep the price of a common listing as it was (%s)', async (_name, listing) => {
        await openPricing(listing);

        expect(
            screen.getByText('admin-pages.accommodations.pricing.basePricing')
        ).toBeInTheDocument();
        expect(screen.queryByText(`${CALCULATED}.note`)).toBeNull();
    });

    it('should not offer price or capacity in the edit form', () => {
        const { sections } = createAccommodationConsolidatedConfig((key) => key, []);
        const ids = sections
            .filter(({ modes }) => modes?.includes('edit'))
            .flatMap(({ fields }) => fields.map(({ id }) => id));

        expect(ids).toContain('name');
        expect(ids.filter((id) => /^(price|extraInfo)\b/.test(id))).toEqual([]);
    });
});

describe('quality score of a complex or hotel', () => {
    const scoreOf = (
        family: 'SINGLE' | 'COMPLEX' | 'HOTEL' | undefined,
        entity: Record<string, unknown>
    ) =>
        computeScore(createAccommodationSignals({ hasVideoGalleryFeature: false, family }), entity);
    const ids = ({ done, pending }: ReturnType<typeof scoreOf>) =>
        [...done, ...pending].map(({ id }) => id);

    it.each([
        'COMPLEX',
        'HOTEL'
    ] as const)('should not take points for the price of a %s', (family) => {
        const ready = scoreOf(family, { hasReadyUnit: true, price: null });

        expect(ids(ready)).not.toContain('price');
        expect(ready.score).toBe(scoreOf('SINGLE', { price: { price: 1 } }).score);
        expect(ready.score).toBeGreaterThan(0);
    });

    it('should ask for a complete unit, whatever the calculated price says', () => {
        const pending = scoreOf('COMPLEX', { hasReadyUnit: false, price: { price: 50_000 } });

        expect(pending.pending.map(({ id }) => id)).toContain('ready-unit');
        expect(pending.score).toBe(0);
    });

    it('should score a common listing as before', () => {
        const signals = createAccommodationSignals({ hasVideoGalleryFeature: false });

        expect(signals.map(({ id, weight }) => `${id}:${weight}`)).toEqual([
            'featured-image:18',
            'gallery-photos:16',
            'photos-alt:6',
            'description:14',
            'summary:6',
            'location-pin:10',
            'contact:8',
            'services:8',
            'price:14',
            'video-gallery:0'
        ]);
    });

    it('should take the category from the listing in the form', () => {
        const scoreShown = (initialValues: Record<string, unknown>) => {
            const { unmount } = renderQualityScore({
                score: <AccommodationQualityScore />,
                initialValues
            });
            const shown = Number.parseInt(
                screen.getByTestId('quality-score-trigger').textContent ?? '',
                10
            );
            unmount();
            return shown;
        };

        expect(scoreShown({ family: 'COMPLEX', hasReadyUnit: true })).toBe(14);
        expect(scoreShown({ family: 'COMPLEX', price: { price: 1 } })).toBe(0);
        expect(scoreShown({ price: { price: 1 } })).toBe(14);
    });

    it('should keep the unit count and readiness when an edit answers without them', async () => {
        const client = createClient();
        const key = accommodationQueryKeys.detail(ID);
        client.setQueryData(key, { ...COMPLEX, hasReadyUnit: true });
        const { unitCount: _omitted, ...edited } = COMPLEX;
        answer({ ...edited, name: 'New name' });

        const { result } = renderHook(() => useUpdateAccommodationMutation(ID), {
            wrapper: ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={client}>{children}</QueryClientProvider>
            )
        });
        await result.current.mutateAsync({ name: 'New name' });

        expect(client.getQueryData(key)).toMatchObject({
            name: 'New name',
            unitCount: 12,
            hasReadyUnit: true
        });
    });
});
