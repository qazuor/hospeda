import { describe, expect, it } from 'vitest';
import { isListingIndexable } from '../../../src/lib/seo/listing-indexability';

describe('isListingIndexable', () => {
    it.each([
        { fetchOk: true, total: 0, expected: false },
        { fetchOk: true, total: 1, expected: true },
        { fetchOk: false, total: 1, expected: false }
    ])('returns $expected with fetchOk=$fetchOk and total=$total', ({
        fetchOk,
        total,
        expected
    }) => {
        expect(isListingIndexable({ fetchOk, total })).toBe(expected);
    });
});
