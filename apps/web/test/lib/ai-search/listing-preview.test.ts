/**
 * @file listing-preview.test.ts
 * @description HOS-3158: the accommodation preview loads the destination listing's
 * own public query (same helper the page uses), keeps the first three rows in order,
 * and applies the type-fallback relaxation (Decision B).
 */

import { describe, expect, it, vi } from 'vitest';
import { loadListingPreview } from '../../../src/lib/ai-search/listing-preview';
import { readAccommodationListingQuery } from '../../../src/lib/listing/accommodation-listing-query';
import { COMMON_ITEM, complexItem, hostelItem } from '../../helpers/unit-card-items';

const mockList = vi.fn();

vi.mock('@/lib/api/endpoints', () => ({
    accommodationsApi: { list: (...args: unknown[]) => mockList(...args) }
}));

vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({ t: (key: string, fallback?: string) => fallback ?? key })
}));

const LISTING_HREF = '/es/alojamientos/?type=HOTEL&hasPool=true';

/** Paginated accommodation list response. */
function page(items: readonly Record<string, unknown>[]) {
    return { ok: true as const, data: { items } };
}

function accommodation(id: string, name: string): Record<string, unknown> {
    return { id, slug: id, name, type: 'HOTEL', price: { price: 50000, currency: 'ARS' } };
}

describe('loadListingPreview (accommodation)', () => {
    it('keeps the first three rows in order', async () => {
        mockList.mockResolvedValueOnce(
            page(['a', 'b', 'c', 'd'].map((id) => accommodation(id, `Casa ${id.toUpperCase()}`)))
        );

        const result = await loadListingPreview({
            href: LISTING_HREF,
            vertical: 'accommodation',
            locale: 'es'
        });

        expect(result).not.toBeNull();
        expect(result?.items.map((i) => i.name)).toEqual(['Casa A', 'Casa B', 'Casa C']);
        expect(result?.href).toBe(LISTING_HREF);
        expect(result?.typeFallback).toBeNull();
    });

    it('requests the exact query the listing page builds (same helper, sort, page size)', async () => {
        mockList.mockResolvedValueOnce(page([accommodation('a', 'Casa')]));

        await loadListingPreview({ href: LISTING_HREF, vertical: 'accommodation', locale: 'es' });

        const expected = readAccommodationListingQuery({
            url: new URL(LISTING_HREF, 'https://hospeda.invalid')
        }).query;
        expect(mockList).toHaveBeenCalledTimes(1);
        expect(mockList.mock.calls[0]?.[0]).toEqual(expected);
        expect(expected).toMatchObject({ pageSize: 20, sortBy: 'isFeatured', sortOrder: 'desc' });
    });

    it('relaxes the type on an empty result and reports the fallback (Decision B)', async () => {
        mockList
            .mockResolvedValueOnce(page([]))
            .mockResolvedValueOnce(page([accommodation('x', 'Casa X')]));

        const result = await loadListingPreview({
            href: LISTING_HREF,
            vertical: 'accommodation',
            locale: 'es'
        });

        expect(mockList).toHaveBeenCalledTimes(2);
        // Second request has no `type` (undefined, not a value).
        expect((mockList.mock.calls[1]?.[0] as Record<string, unknown>).type).toBeUndefined();
        expect(mockList.mock.calls[1]?.[0]).toMatchObject({ hasPool: true });
        expect(result?.items).toHaveLength(1);
        expect(result?.typeFallback).toEqual(['HOTEL']);
        // The "see all" href points at the relaxed listing (without `type`).
        expect(result?.href).toBe('/es/alojamientos/?hasPool=true');
    });

    it('keeps the exact href when the typed search already has results', async () => {
        mockList.mockResolvedValueOnce(page([accommodation('a', 'Casa A')]));

        const result = await loadListingPreview({
            href: LISTING_HREF,
            vertical: 'accommodation',
            locale: 'es'
        });

        expect(mockList).toHaveBeenCalledTimes(1);
        expect(result?.typeFallback).toBeNull();
        expect(result?.href).toBe(LISTING_HREF);
    });

    it('says the price is per bed only when the cheapest place is a bed (HOS-55)', async () => {
        mockList.mockResolvedValueOnce(page([hostelItem(), complexItem(), COMMON_ITEM]));

        const result = await loadListingPreview({
            href: LISTING_HREF,
            vertical: 'accommodation',
            locale: 'es'
        });

        const [hostel, complex, common] = (result?.items ?? []).map(({ detail }) => detail);
        const perNight = 'aiSearch.chat.pricePerNight';
        expect(hostel?.endsWith(`${perNight} accommodations.units.listing.perBed`)).toBe(true);
        expect(complex?.endsWith(perNight)).toBe(true);
        expect(common?.endsWith(perNight)).toBe(true);
    });

    it('returns null when the listing request fails', async () => {
        mockList.mockResolvedValueOnce({ ok: false, error: { message: 'boom' } });

        const result = await loadListingPreview({
            href: LISTING_HREF,
            vertical: 'accommodation',
            locale: 'es'
        });

        expect(result).toBeNull();
    });
});
