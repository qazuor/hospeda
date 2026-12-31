/**
 * HOS-55 (AC-11.5, web side): the "Complejos" filter of the listings and the map, from the URL to
 * the panel and back. Which listings each value returns is proved in the API suites.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilterSidebar } from '@/components/shared/filters/FilterSidebar.client';
import type { FilterGroup } from '@/components/shared/filters/filter-types/filter.types';
import { parseAccommodationListingFilters } from '@/lib/accommodation-listing-filters/parse-listing-filters';
import { buildAccommodationPassthroughFilters } from '@/lib/accommodation-listing-filters/passthrough-filters';
import { buildAccommodationsFilterGroups } from '@/lib/filters/accommodations-filter-groups';
import { buildComplexInitialParams } from '@/lib/filters/complex-filter-group';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildAccommodationMapFilters } from '@/lib/maps/accommodation-map-view-model';

const CATALOG = { destinations: [], amenities: [], features: [] } as const;

/** The groups of the three pages with the filter. */
function groupsOf(page: string, locale: SupportedLocale = 'es'): readonly FilterGroup[] {
    const { t } = createTranslations(locale);
    return page === 'map'
        ? buildAccommodationMapFilters({ locale, ...CATALOG }).filterGroups
        : buildAccommodationsFilterGroups({ t, ...CATALOG, excludeType: page === 'type' });
}

/** Renders the panel as a page does for a URL, and answers what it navigates to. */
function renderPanel({ query, page = 'list' }: { query: string; page?: string }) {
    const { t, tPlural } = createTranslations('es');
    const filters = parseAccommodationListingFilters({ searchParams: new URLSearchParams(query) });
    const onFiltersChange = vi.fn<(params: URLSearchParams) => void>();
    const { container } = render(
        <FilterSidebar
            locale="es"
            filters={groupsOf(page)}
            initialParams={buildComplexInitialParams({ family: filters.family })}
            passthroughFilters={buildAccommodationPassthroughFilters({ filters, t, tPlural })}
            onFiltersChange={onFiltersChange}
        />
    );
    const navigate = (): string | null | undefined => {
        act(() => {
            vi.advanceTimersByTime(600);
        });
        return onFiltersChange.mock.lastCall?.[0].get('complejos');
    };
    /** The checked option of the sidebar and of the closed drawer. */
    const checked = () =>
        Array.from(container.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked'))
            .map((input) => input.closest('label')?.textContent)
            .filter((text) => /complejos|todo/i.test(text ?? ''));
    return { navigate, checked, onFiltersChange };
}

/** Picks an option in the sidebar, the first copy of the panel. */
function pick(name: string): void {
    fireEvent.click(screen.getAllByLabelText(name)[0] as Element);
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({
            matches: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn()
        }))
    );
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('the "Complejos" group', () => {
    it.each([
        ['es', 'Complejos', ['Mostrar todo', 'Sin complejos', 'Solo complejos']],
        ['en', 'Complexes', ['Show all', 'No complexes', 'Complexes only']],
        ['pt', 'Complexos', ['Mostrar tudo', 'Sem complexos', 'Só complexos']]
    ] as const)('has its three options in %s', (locale, label, options) => {
        const group = groupsOf('list', locale).find(({ id }) => id === 'complejos');

        expect(group).toEqual({
            id: 'complejos',
            label,
            type: 'radio',
            options: ['', 'sin', 'solo'].map((value, index) => ({ value, label: options[index] }))
        });
    });

    it.each([
        'list',
        'type',
        'map'
    ])('goes right after "Solo destacados" in the %s page', (page) => {
        const ids = groupsOf(page).map(({ id }) => id);

        expect(ids.filter((id) => id === 'complejos')).toHaveLength(1);
        expect(ids[ids.indexOf('isFeatured') + 1]).toBe('complejos');
    });
});

describe('the panel', () => {
    it.each([
        ['', 'Mostrar todo'],
        ['complejos=todos', 'Mostrar todo'],
        ['complejos=MULTI', 'Mostrar todo'],
        ['complejos=sin', 'Sin complejos'],
        ['complejos=solo', 'Solo complejos']
    ])('opens "%s" with its option checked, in the sidebar and in the drawer', (query, label) => {
        expect(renderPanel({ query }).checked()).toEqual([label, label]);
    });

    it.each(['list', 'type', 'map'])('writes and clears the param in the %s page', (page) => {
        const { navigate } = renderPanel({ query: '', page });

        pick('Solo complejos');
        expect(navigate()).toBe('solo');
        pick('Sin complejos');
        expect(navigate()).toBe('sin');
        pick('Mostrar todo');
        expect(navigate()).toBeNull();
    });

    it('keeps the param when another filter changes', () => {
        const { navigate, onFiltersChange } = renderPanel({ query: 'complejos=solo' });

        fireEvent.click(screen.getAllByText('Solo destacados')[0] as Element);

        expect(navigate()).toBe('solo');
        expect(onFiltersChange.mock.lastCall?.[0].get('isFeatured')).toBe('true');
    });

    it('counts it once and removes it with one gesture', () => {
        const { navigate, checked } = renderPanel({ query: 'complejos=solo' });

        // Not in the generic removable filters: only its own group can remove it.
        expect(screen.queryAllByLabelText(/^Quitar filtro/)).toHaveLength(0);
        // One reset per copy of the panel.
        const resets = screen.getAllByLabelText('Limpiar Complejos');
        expect(resets).toHaveLength(2);
        fireEvent.click(resets[0] as Element);

        expect(navigate()).toBeNull();
        expect(checked()).toEqual(['Mostrar todo', 'Mostrar todo']);
        expect(screen.queryAllByLabelText('Limpiar Complejos')).toHaveLength(0);
    });
});

/** Astro pages cannot be rendered in Vitest, so this reads their source. */
describe.each([
    'index.astro',
    'tipo/[type]/index.astro',
    'mapa.astro'
])('alojamientos/%s', (page) => {
    const src = readFileSync(
        resolve(__dirname, '../../../src/pages/[lang]/alojamientos', page),
        'utf8'
    );

    it('opens the panel with the value of the URL', () => {
        expect(src).toContain(
            'Object.assign(initialParams, buildComplexInitialParams({ family }));'
        );
        expect(src).toContain('initialParams={initialParams}');
    });
});

describe.each(['index.astro', 'tipo/[type]/index.astro'])('the empty state of %s', (page) => {
    it('offers to remove the filter, once', () => {
        const src = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/alojamientos', page),
            'utf8'
        );

        expect(src.match(/getComplexFilterLabel\(\{ family, t \}\)/g)).toHaveLength(1);
        expect(src).toContain('urlWithoutKeys([COMPLEX_FILTER_PARAM])');
    });
});
