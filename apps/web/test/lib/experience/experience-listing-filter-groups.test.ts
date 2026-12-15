/**
 * @file experience-listing-filter-groups.test.ts
 * @description The experiences sidebar must always carry the price slider
 * (HOS-3052), on the listing and on the type landings; the type control only on
 * the listing (HOS-3040).
 */
import { describe, expect, it } from 'vitest';
import { buildExperienceListingFilterGroups } from '../../../src/lib/experience/experience-listing-filter-groups';

const t = ((_key: string, fallback?: string) => fallback ?? _key) as never;
const build = (includeTypeGroup: boolean) =>
    buildExperienceListingFilterGroups({
        t,
        destinations: [],
        amenities: [],
        features: [],
        includeTypeGroup
    });

describe('buildExperienceListingFilterGroups', () => {
    it.each([true, false])('includes the price dual-range (includeTypeGroup=%s)', (flag) => {
        const price = build(flag).find((group) => group.id === 'price');

        expect(price).toMatchObject({ type: 'dual-range', includeNullParam: 'includeNoPrice' });
    });

    it('has the type control only when asked', () => {
        expect(build(true).some((group) => group.id === 'type')).toBe(true);
        expect(build(false).some((group) => group.id === 'type')).toBe(false);
    });
});
