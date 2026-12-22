/**
 * @file FilterSidebar.passthrough.test.tsx
 * @description HOS-3197 regression: URL filters that have no sidebar control
 * (`maxGuests`, `currency`, ...) must show as removable active filters, count
 * toward the badge, survive an unrelated sidebar change and be dropped by
 * "clear all" / their own remove button.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilterSidebar } from '@/components/shared/filters/FilterSidebar.client';
import type {
    FilterGroup,
    PassthroughFilter
} from '@/components/shared/filters/filter-types/filter.types';

beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: (query: string) => ({
            matches: false,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn()
        })
    });
});

vi.mock('@/lib/i18n', () => ({
    createTranslations: (_locale: string) => ({
        t: (key: string, fallback?: string) => fallback ?? key,
        tPlural: (key: string, _count: number) => key
    })
}));

vi.mock('@/lib/cn', () => ({
    cn: (...classes: (string | undefined | false | null)[]) => classes.filter(Boolean).join(' ')
}));

vi.mock('@/components/shared/filters/FilterSidebar.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const PASSTHROUGH: readonly PassthroughFilter[] = [
    { id: 'maxGuests', label: 'Hasta 4 huéspedes', params: { maxGuests: '4' } },
    { id: 'currency', label: 'Moneda: ARS', params: { currency: 'ARS' } }
];

const FILTERS: readonly FilterGroup[] = [{ id: 'isFeatured', label: 'Destacados', type: 'toggle' }];

describe('FilterSidebar passthrough filters (HOS-3197)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows each passthrough filter as a chip and counts it as active', () => {
        render(
            <FilterSidebar
                locale="es"
                filters={FILTERS}
                passthroughFilters={PASSTHROUGH}
            />
        );

        expect(screen.getAllByText('Hasta 4 huéspedes').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Moneda: ARS').length).toBeGreaterThan(0);
        expect(screen.getAllByText('2').length).toBeGreaterThan(0);
    });

    it('removes only the clicked filter from the URL it navigates to', () => {
        const onFiltersChange = vi.fn();
        render(
            <FilterSidebar
                locale="es"
                filters={FILTERS}
                passthroughFilters={PASSTHROUGH}
                onFiltersChange={onFiltersChange}
            />
        );

        fireEvent.click(screen.getAllByLabelText('Quitar filtro: Hasta 4 huéspedes')[0] as Element);
        act(() => {
            vi.advanceTimersByTime(600);
        });

        expect(onFiltersChange).toHaveBeenCalledTimes(1);
        const params = onFiltersChange.mock.calls[0]?.[0] as URLSearchParams;
        expect(params.has('maxGuests')).toBe(false);
        expect(params.get('currency')).toBe('ARS');
    });

    it('keeps passthrough params when an unrelated filter changes', () => {
        const onFiltersChange = vi.fn();
        render(
            <FilterSidebar
                locale="es"
                filters={FILTERS}
                passthroughFilters={PASSTHROUGH}
                onFiltersChange={onFiltersChange}
            />
        );

        fireEvent.click(screen.getAllByRole('switch')[0] ?? screen.getAllByRole('checkbox')[0]!);
        act(() => {
            vi.advanceTimersByTime(600);
        });

        const params = onFiltersChange.mock.calls[0]?.[0] as URLSearchParams;
        expect(params.get('maxGuests')).toBe('4');
        expect(params.get('currency')).toBe('ARS');
    });

    it('drops every passthrough param on clear all', () => {
        const onFiltersChange = vi.fn();
        render(
            <FilterSidebar
                locale="es"
                filters={FILTERS}
                passthroughFilters={PASSTHROUGH}
                onFiltersChange={onFiltersChange}
            />
        );

        fireEvent.click(screen.getAllByText('Limpiar filtros')[0] as Element);
        act(() => {
            vi.advanceTimersByTime(600);
        });

        const params = onFiltersChange.mock.calls[0]?.[0] as URLSearchParams;
        expect(params.has('maxGuests')).toBe(false);
        expect(params.has('currency')).toBe(false);
    });
});
