import { describe, expect, it } from 'vitest';
import { parseAccommodationListingFilters } from '../parse-listing-filters';
import { buildAccommodationPassthroughFilters } from '../passthrough-filters';

const t = (key: string, _fallback?: string, params?: Record<string, unknown>) =>
    `${key}|${String(params?.value ?? '')}`;
const tPlural = (key: string, count: number, params?: Record<string, unknown>) =>
    `${key}#${count}|${String(params?.value ?? '')}`;

describe('buildAccommodationPassthroughFilters (HOS-3197)', () => {
    it('returns one removable filter per URL param that has no sidebar control', () => {
        const filters = parseAccommodationListingFilters({
            searchParams: new URLSearchParams(
                'maxGuests=4&maxBedrooms=2&maxBathrooms=1&maxRating=4&currency=ARS'
            )
        });

        const result = buildAccommodationPassthroughFilters({ filters, t, tPlural });

        expect(result.map((f) => f.id)).toEqual([
            'maxGuests',
            'maxBedrooms',
            'maxBathrooms',
            'maxRating',
            'currency'
        ]);
        expect(result.map((f) => f.params)).toEqual([
            { maxGuests: '4' },
            { maxBedrooms: '2' },
            { maxBathrooms: '1' },
            { maxRating: '4' },
            { currency: 'ARS' }
        ]);
        expect(result[0]?.label).toBe('aiSearch.chips.maxGuests#4|4');
        expect(result[4]?.label).toBe('accommodations.sidebar.activeCurrency|ARS');
    });

    it('leaves complejos out: the panel has its own control (HOS-55)', () => {
        const filters = parseAccommodationListingFilters({
            searchParams: new URLSearchParams({ complejos: 'solo' })
        });

        expect(filters.family).toBe('MULTI');
        expect(buildAccommodationPassthroughFilters({ filters, t, tPlural })).toEqual([]);
    });

    it('returns nothing when none of those params is present or valid', () => {
        const filters = parseAccommodationListingFilters({
            searchParams: new URLSearchParams('q=casa&maxGuests=abc&currency=XYZ')
        });

        expect(buildAccommodationPassthroughFilters({ filters, t, tPlural })).toEqual([]);
    });
});
