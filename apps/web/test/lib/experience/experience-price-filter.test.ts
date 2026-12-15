/**
 * @file experience-price-filter.test.ts
 * @description Behaviour tests for the experiences price filter helpers (HOS-3052).
 */
import { describe, expect, it } from 'vitest';
import {
    buildExperiencePriceFilterGroup,
    EXPERIENCE_PRICE_SLIDER_MAX,
    parseExperiencePriceFilter,
    toExperiencePriceApiParams
} from '../../../src/lib/experience/experience-price-filter';

const parse = (qs: string) => parseExperiencePriceFilter({ searchParams: new URLSearchParams(qs) });

describe('parseExperiencePriceFilter', () => {
    it('reads pesos bounds and an explicit includeNoPrice=false', () => {
        expect(parse('minPrice=5000&maxPrice=20000&includeNoPrice=false')).toEqual({
            minPrice: 5000,
            maxPrice: 20000,
            includeNoPrice: false
        });
    });

    it('keeps a zero bound', () => {
        expect(parse('minPrice=0').minPrice).toBe(0);
    });

    it('drops junk, negatives and empty values instead of forwarding them', () => {
        expect(parse('minPrice=abc&maxPrice=-5')).toEqual({
            minPrice: undefined,
            maxPrice: undefined,
            includeNoPrice: undefined
        });
        expect(parse('minPrice=&maxPrice=%20').minPrice).toBeUndefined();
    });

    it('ignores an inverted range', () => {
        const values = parse('minPrice=9000&maxPrice=1000');

        expect(values.minPrice).toBeUndefined();
        expect(values.maxPrice).toBeUndefined();
    });

    it('treats includeNoPrice=true like absent', () => {
        expect(parse('includeNoPrice=true').includeNoPrice).toBeUndefined();
    });
});

describe('toExperiencePriceApiParams', () => {
    it('converts pesos to integer centavos', () => {
        expect(
            toExperiencePriceApiParams({
                values: { minPrice: 1500, maxPrice: 20000.5, includeNoPrice: undefined }
            })
        ).toEqual({ minPrice: 150000, maxPrice: 2000050 });
    });

    it('sends a zero bound and omits unset ones', () => {
        expect(
            toExperiencePriceApiParams({
                values: { minPrice: 0, maxPrice: undefined, includeNoPrice: false }
            })
        ).toEqual({ minPrice: 0, includeNoPrice: false });
        expect(
            toExperiencePriceApiParams({
                values: { minPrice: undefined, maxPrice: undefined, includeNoPrice: undefined }
            })
        ).toEqual({});
    });
});

describe('buildExperiencePriceFilterGroup', () => {
    it('is the id "price" dual range wired to includeNoPrice (so the sidebar emits minPrice/maxPrice)', () => {
        const group = buildExperiencePriceFilterGroup({
            t: ((_k: string, d?: string) => d ?? '') as never
        });

        expect(group).toMatchObject({
            id: 'price',
            type: 'dual-range',
            max: EXPERIENCE_PRICE_SLIDER_MAX,
            includeNullParam: 'includeNoPrice',
            defaultIncludeNull: true
        });
    });
});
