/**
 * @file ListingComparisonMatrix.test.tsx
 * @description The venue and experience comparison matrix (HOS-3128).
 *
 * Real i18n and real card transforms: only the protected API client and the
 * entitlement guard are mocked, so the Spanish copy, the attribute rows and the
 * per-vertical store wiring are verified end to end without a network.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingComparisonMatrix } from '../../../../src/components/shared/compare/ListingComparisonMatrix.client';
import { getCompareStore } from '../../../../src/store/compare-store';
import { COMPARE_VERTICALS } from '../../../../src/store/compare-verticals';

const mocks = vi.hoisted(() => ({
    venueCompare: vi.fn(),
    experienceCompare: vi.fn(),
    guard: { canCompare: true, isLoading: false, maxItems: 5 }
}));

vi.mock('../../../../src/components/shared/compare/ComparisonMatrix.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('@/hooks/useCompareGuard', () => ({ useCompareGuard: () => mocks.guard }));
vi.mock('../../../../src/lib/api/endpoints-protected', () => ({
    protectedVenuesApi: { compare: (...args: unknown[]) => mocks.venueCompare(...args) },
    protectedExperiencesApi: { compare: (...args: unknown[]) => mocks.experienceCompare(...args) }
}));

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

/** The API shape of `openingHours` (`OpeningHoursSchema`): ISO day abbreviations. */
const week = (open: string, close: string) => ({
    timezone: 'America/Argentina/Buenos_Aires',
    days: {
        mon: { closed: false, shifts: [{ open, close }] },
        tue: { closed: false, shifts: [{ open, close }] },
        wed: { closed: false, shifts: [{ open, close }] },
        thu: { closed: false, shifts: [{ open, close }] },
        fri: { closed: false, shifts: [{ open, close }] },
        sat: { closed: false, shifts: [{ open, close }] },
        sun: { closed: true, shifts: [] }
    }
});

const venue = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    slug: `local-${id.slice(0, 2)}`,
    name: `Local ${id.slice(0, 2)}`,
    summary: 'Un local',
    type: 'RESTAURANT',
    priceRange: 'MID',
    entryKind: 'paid',
    entryPriceFrom: 500000,
    openingHours: week('09:00', '18:00'),
    averageRating: 4,
    reviewsCount: 3,
    isFeatured: false,
    destination: { id, name: 'Colón', slug: 'colon' },
    amenities: [{ amenityId: id, slug: 'wifi', icon: null }],
    features: [],
    ...over
});

const experience = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    slug: `exp-${id.slice(0, 2)}`,
    name: `Experiencia ${id.slice(0, 2)}`,
    summary: 'Una experiencia',
    type: 'EXCURSION',
    priceFrom: 1000000,
    priceUnit: 'per_person',
    isPriceOnRequest: false,
    durationMinutes: 150,
    averageRating: 5,
    reviewsCount: 1,
    isFeatured: false,
    destination: { id, name: 'Gualeguaychú', slug: 'gualeguaychu' },
    amenities: [],
    features: [],
    ...over
});

const reset = (): void => {
    for (const vertical of COMPARE_VERTICALS) getCompareStore(vertical).clear();
    localStorage.clear();
    mocks.venueCompare.mockReset();
    mocks.experienceCompare.mockReset();
    mocks.guard = { canCompare: true, isLoading: false, maxItems: 5 };
};

describe('ListingComparisonMatrix (HOS-3128)', () => {
    beforeEach(reset);
    afterEach(reset);

    it('shows the venue empty state with fewer than two venues selected', () => {
        // Arrange
        getCompareStore('venue').add(A);

        // Act
        render(
            <ListingComparisonMatrix
                vertical="venue"
                locale="es"
            />
        );

        // Assert
        expect(screen.getByText('No hay locales para comparar')).toBeTruthy();
        expect(mocks.venueCompare).not.toHaveBeenCalled();
    });

    it('never reads another vertical selection: accommodations selected leave venues empty', () => {
        // Arrange
        getCompareStore('accommodation').add(A);
        getCompareStore('accommodation').add(B);

        // Act
        render(
            <ListingComparisonMatrix
                vertical="venue"
                locale="es"
            />
        );

        // Assert
        expect(screen.getByText('No hay locales para comparar')).toBeTruthy();
        expect(mocks.venueCompare).not.toHaveBeenCalled();
    });

    it('hydrates the venue selection and renders type, price range, entry, hours and amenities', async () => {
        // Arrange
        getCompareStore('venue').add(A);
        getCompareStore('venue').add(B);
        mocks.venueCompare.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    venue(A),
                    venue(B, {
                        type: 'BAR',
                        priceRange: 'HIGH',
                        entryKind: 'free',
                        averageRating: 5
                    })
                ]
            }
        });

        // Act
        render(
            <ListingComparisonMatrix
                vertical="venue"
                locale="es"
            />
        );
        const table = await screen.findByRole('table');

        // Assert
        expect(mocks.venueCompare).toHaveBeenCalledWith({ ids: [A, B] });
        for (const key of ['type', 'priceRange', 'entryPrice', 'hours', 'amenities', 'rating']) {
            expect(within(table).getByTestId(`comparison-row-${key}`)).toBeTruthy();
        }
        expect(within(table).getByTestId('comparison-row-entryPrice').textContent).toContain(
            'Gratis'
        );
        const hours = within(table).getAllByTestId('comparison-row-hours')[0]?.textContent ?? '';
        expect(hours).toContain('09:00 – 18:00');
        expect(hours).toContain('Cerrado');
        const links = within(table).getAllByRole('link', { name: 'Ver detalle' });
        expect(links.map((a) => a.getAttribute('href'))).toEqual([
            '/es/comer-y-salir/local-11/',
            '/es/comer-y-salir/local-22/'
        ]);
        // The 5.0 rating beats the 4.0 one.
        expect(within(table).getByTestId(`best-value-rating-${B}`)).toBeTruthy();
        expect(within(table).queryByTestId(`best-value-rating-${A}`)).toBeNull();
    });

    it('hydrates experiences with price per unit and duration, and links to experiencias', async () => {
        // Arrange
        getCompareStore('experience').add(A);
        getCompareStore('experience').add(B);
        mocks.experienceCompare.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    experience(A),
                    experience(B, { priceFrom: 800000, durationMinutes: 45, averageRating: 3 })
                ]
            }
        });

        // Act
        render(
            <ListingComparisonMatrix
                vertical="experience"
                locale="es"
            />
        );
        const table = await screen.findByRole('table');

        // Assert
        expect(mocks.experienceCompare).toHaveBeenCalledWith({ ids: [A, B] });
        const duration = within(table).getByTestId('comparison-row-duration').textContent ?? '';
        expect(duration).toContain('2 h 30 min');
        expect(duration).toContain('45 min');
        // Same unit for both, so the cheaper one is crowned.
        expect(within(table).getByTestId(`best-value-price-${B}`)).toBeTruthy();
        expect(
            within(table)
                .getAllByRole('link', { name: 'Ver detalle' })
                .map((a) => a.getAttribute('href'))
        ).toEqual(['/es/experiencias/exp-11/', '/es/experiencias/exp-22/']);
    });

    it('does not crown a price winner when the experiences bill different units', async () => {
        // Arrange
        getCompareStore('experience').add(A);
        getCompareStore('experience').add(B);
        mocks.experienceCompare.mockResolvedValue({
            ok: true,
            data: {
                items: [experience(A), experience(B, { priceFrom: 100, priceUnit: 'per_group' })]
            }
        });

        // Act
        render(
            <ListingComparisonMatrix
                vertical="experience"
                locale="es"
            />
        );
        const table = await screen.findByRole('table');

        // Assert
        expect(within(table).queryByTestId(`best-value-price-${A}`)).toBeNull();
        expect(within(table).queryByTestId(`best-value-price-${B}`)).toBeNull();
    });

    it('does not crown a price winner when the unit of the amounts is unknown', async () => {
        // Arrange
        getCompareStore('experience').add(A);
        getCompareStore('experience').add(B);
        mocks.experienceCompare.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    experience(A, { priceUnit: null }),
                    experience(B, { priceFrom: 100, priceUnit: null })
                ]
            }
        });

        // Act
        render(
            <ListingComparisonMatrix
                vertical="experience"
                locale="es"
            />
        );
        const table = await screen.findByRole('table');

        // Assert
        expect(within(table).queryByTestId(`best-value-price-${A}`)).toBeNull();
        expect(within(table).queryByTestId(`best-value-price-${B}`)).toBeNull();
    });

    it('shades a differing row and clears the shading with the toggle', async () => {
        // Arrange
        getCompareStore('venue').add(A);
        getCompareStore('venue').add(B);
        mocks.venueCompare.mockResolvedValue({
            ok: true,
            data: { items: [venue(A), venue(B, { type: 'BAR' })] }
        });
        render(
            <ListingComparisonMatrix
                vertical="venue"
                locale="es"
            />
        );
        await screen.findByRole('table');

        // Act / Assert
        expect(screen.getByTestId('comparison-row-type').className).toContain('rowDiffers');
        expect(screen.getByTestId('comparison-row-reviews').className).not.toContain('rowDiffers');
        fireEvent.click(screen.getByRole('button', { name: 'Resaltar diferencias' }));
        expect(screen.getByTestId('comparison-row-type').className).not.toContain('rowDiffers');
    });

    it('answers the plan limit with the venue copy and a plans link', async () => {
        // Arrange
        getCompareStore('venue').add(A);
        getCompareStore('venue').add(B);
        mocks.guard = { canCompare: true, isLoading: false, maxItems: 2 };
        mocks.venueCompare.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'LIMIT_REACHED' }
        });

        // Act
        render(
            <ListingComparisonMatrix
                vertical="venue"
                locale="es"
            />
        );
        const alert = await screen.findByRole('alert');

        // Assert
        expect(alert.textContent).toContain('Llegaste al máximo');
        expect(alert.textContent).toContain('hasta 2 locales');
    });

    it('answers an upsell when the plan lacks the entitlement', async () => {
        // Arrange
        getCompareStore('experience').add(A);
        getCompareStore('experience').add(B);
        mocks.experienceCompare.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'ENTITLEMENT_REQUIRED' }
        });

        // Act
        render(
            <ListingComparisonMatrix
                vertical="experience"
                locale="es"
                gatePlanNames={['Turista VIP']}
            />
        );
        const alert = await screen.findByRole('alert');

        // Assert
        expect(alert.textContent).toContain('Comparación de experiencias');
        expect(alert.textContent).toContain('Turista VIP');
        expect(within(alert).getByRole('link', { name: 'Ver planes' })).toBeTruthy();
    });

    it('re-fetches when the selection changes', async () => {
        // Arrange
        getCompareStore('venue').add(A);
        getCompareStore('venue').add(B);
        mocks.venueCompare.mockResolvedValue({
            ok: true,
            data: { items: [venue(A), venue(B)] }
        });
        render(
            <ListingComparisonMatrix
                vertical="venue"
                locale="es"
            />
        );
        await screen.findByRole('table');

        // Act
        act(() => {
            getCompareStore('venue').remove(B);
        });

        // Assert
        expect(await screen.findByText('No hay locales para comparar')).toBeTruthy();
    });
});
