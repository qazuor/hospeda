/**
 * HOS-55 (AC-11.10): a complex or hotel in the comparison. It runs the real card transform and the
 * real translations: only the network, the selection and the plan are replaced.
 */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ComparisonMatrix } from '@/components/shared/compare/ComparisonMatrix.client';
import type { SupportedLocale } from '@/lib/i18n';
import { COMMON_ITEM, complexItem, hostelItem } from '../../../helpers/unit-card-items';

const mocks = vi.hoisted(() => ({ compare: vi.fn(), selection: { ids: ['a', 'b'], items: [] } }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    protectedAccommodationsApi: { compare: mocks.compare }
}));
vi.mock('@/hooks/useCompareGuard', () => ({
    useCompareGuard: () => ({ canCompare: true, isLoading: false, maxItems: 5 })
}));
vi.mock('@/store/compare-store', () => ({ useCompareStore: () => mocks.selection }));

/** Compares the items and reads each row as its cells, without the best-value marks. */
async function compare(items: readonly Record<string, unknown>[], locale: SupportedLocale = 'es') {
    mocks.compare.mockResolvedValue({ ok: true, data: { items } });
    const { container } = render(<ComparisonMatrix locale={locale} />);
    await screen.findByTestId('comparison-row-price');
    const rows = Array.from(container.querySelectorAll('[data-testid^="comparison-row-"]'))
        .filter((row) => row.tagName === 'TR')
        .map((row) => row.getAttribute('data-testid')?.replace('comparison-row-', ''));
    const cells = (row: string) =>
        Array.from(screen.getByTestId(`comparison-row-${row}`).querySelectorAll('td')).map((cell) =>
            (cell.firstElementChild?.textContent ?? '').replace(/[\u00a0\u202f]/g, ' ')
        );
    const winners = (row: string) =>
        Array.from(container.querySelectorAll(`[data-testid^="best-value-${row}-"]`)).map((mark) =>
            mark.getAttribute('data-testid')?.replace(`best-value-${row}-`, '')
        );
    return { rows, cells, winners };
}

const withId = (item: Record<string, unknown>, id: string, price?: number) => ({
    ...item,
    id,
    ...(price === undefined ? {} : { price: { price, currency: 'ARS' } })
});

beforeEach(() => {
    vi.clearAllMocks();
});

describe('ComparisonMatrix with complexes and hotels (HOS-55)', () => {
    it('says "Desde" and the capacity per unit of a complex, and only the price of a common listing', async () => {
        const { cells } = await compare([
            withId({ ...complexItem(), extraInfo: { capacity: 6 } }, 'a', 70_000),
            withId(COMMON_ITEM, 'b', 50_000)
        ]);

        expect(cells('price')).toEqual(['Desde $ 70.000', '$ 50.000 /noche']);
        expect(cells('capacity')).toEqual(['Hasta 6 por cabaña', 'Hasta 4 personas']);
    });

    it.each([
        ['es', 'Desde $ 18.000 por cama', ['Hasta 6 por habitación', 'Hasta 4 personas', 'N/D']],
        ['en', 'From ARS 18,000 per bed', ['Up to 6 per room', 'Up to 4 people', 'N/A']],
        ['pt', 'A partir de ARS 18.000 por cama', ['Até 6 por quarto', 'Até 4 pessoas', 'N/D']]
    ] as const)('says "por cama" of a hostel and the capacity of each one in %s', async (locale, price, capacity) => {
        const { cells } = await compare(
            [
                withId({ ...hostelItem(), extraInfo: { capacity: 6 } }, 'a'),
                withId(COMMON_ITEM, 'b'),
                withId({ ...COMMON_ITEM, extraInfo: undefined }, 'c')
            ],
            locale
        );

        expect(cells('price')[0]).toBe(price);
        expect(cells('capacity')).toEqual(capacity);
    });

    it('names no unit without the word of the owner, and no capacity without the data', async () => {
        const { cells } = await compare([
            withId({ ...complexItem({ unitNoun: null }), extraInfo: { capacity: 6 } }, 'a'),
            withId({ ...complexItem(), extraInfo: undefined }, 'b')
        ]);

        expect(cells('capacity')).toEqual(['Hasta 6 personas', 'N/D']);
    });

    it('marks no best price nor best capacity between a complex and a common listing', async () => {
        const { winners } = await compare([
            withId({ ...complexItem(), extraInfo: { capacity: 6 } }, 'a', 40_000),
            withId(COMMON_ITEM, 'b', 50_000),
            withId(COMMON_ITEM, 'c', 60_000)
        ]);

        expect(winners('price')).toEqual([]);
        expect(winners('capacity')).toEqual([]);
    });

    it('marks the cheapest "Desde" between two complexes', async () => {
        const { winners } = await compare([
            withId(complexItem(), 'a', 70_000),
            withId(complexItem(), 'b', 60_000)
        ]);

        expect(winners('price')).toContain('b');
        expect(winners('price')).not.toContain('a');
    });

    it('shades the price row when a "Desde" and a fixed price have the same amount', async () => {
        await compare([withId(complexItem(), 'a', 70_000), withId(COMMON_ITEM, 'b', 70_000)]);

        expect(screen.getByTestId('comparison-row-price').className).toContain('rowDiffers');
    });

    it('compares common listings as before: same rows, plain price and a best price', async () => {
        const { rows, cells, winners } = await compare([
            withId(COMMON_ITEM, 'a', 70_000),
            withId(COMMON_ITEM, 'b', 50_000)
        ]);

        expect(rows).toEqual([
            'type',
            'price',
            'location',
            'rating',
            'reviews',
            'featured',
            'summary'
        ]);
        expect(cells('price')).toEqual(['$ 70.000 /noche', '$ 50.000 /noche']);
        expect(winners('price')).toContain('b');
        expect(winners('price')).not.toContain('a');
    });
});
