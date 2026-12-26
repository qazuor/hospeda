/**
 * HOS-55: the four unit keys, written by hand from the spec and compared field by field,
 * so a lockstep change of the code and the migration still turns this file red.
 */
import { describe, expect, it } from 'vitest';
import { getCatalogKey } from '../../src/catalog/key-catalog.js';
import { EntitlementKeyEnum, LimitKeyEnum } from '../../src/catalog/key-enums.js';

const EXPECTED = [
    {
        key: 'max_complex_units',
        kind: 'limit',
        scope: 'vertical',
        aggregationStrategy: 'SUM',
        enforcementStrategy: 'UNPUBLISH',
        keyClass: 'COMMERCIAL',
        countingWindow: 'calendar_month'
    },
    {
        key: 'max_hotel_rooms',
        kind: 'limit',
        scope: 'vertical',
        aggregationStrategy: 'SUM',
        enforcementStrategy: 'UNPUBLISH',
        keyClass: 'COMMERCIAL',
        countingWindow: 'calendar_month'
    },
    {
        key: 'max_photos_per_unit',
        kind: 'limit',
        scope: 'vertical',
        aggregationStrategy: 'SUM',
        enforcementStrategy: 'ARCHIVE',
        keyClass: 'COMMERCIAL',
        countingWindow: 'calendar_month'
    },
    {
        key: 'view_unit_stats',
        kind: 'entitlement',
        scope: 'vertical',
        aggregationStrategy: 'MAX',
        enforcementStrategy: 'NONE',
        keyClass: 'COMMERCIAL',
        countingWindow: null
    }
] as const;

describe('HOS-55 unit keys', () => {
    it.each(EXPECTED)('declares $key with the attributes of the spec', (expected) => {
        expect(getCatalogKey({ key: expected.key })).toStrictEqual(expected);
    });

    it('names the four keys in the enums', () => {
        expect([
            LimitKeyEnum.MAX_COMPLEX_UNITS,
            LimitKeyEnum.MAX_HOTEL_ROOMS,
            LimitKeyEnum.MAX_PHOTOS_PER_UNIT,
            EntitlementKeyEnum.VIEW_UNIT_STATS
        ]).toEqual(EXPECTED.map(({ key }) => key));
    });
});
