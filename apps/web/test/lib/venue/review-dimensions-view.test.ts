/**
 * @file review-dimensions-view.test.ts
 * @description Unit tests for the pure review-dimension projections
 * (HOS-1866 / 6.6, AC:6:10). The catalog is the single source of truth: the
 * offered set follows the published dimension ids and the average set
 * follows the aggregate keys, always in catalog order.
 */

import { describe, expect, it } from 'vitest';
import {
    parsePublicDimensionRatings,
    parseReviewDimensionIds,
    resolveDimensionAverages,
    resolveOfferedReviewDimensions
} from '../../../src/lib/venue/review-dimensions-view';

const VERTICAL = 'venue' as const;

describe('resolveOfferedReviewDimensions', () => {
    it('returns the catalog entries of the published ids, in the published order', () => {
        const offered = resolveOfferedReviewDimensions({
            vertical: VERTICAL,
            dimensionIds: ['drinks', 'music', 'value']
        });

        expect(offered.map((dimension) => dimension.labelKey)).toEqual([
            'review.dimensions.drinks',
            'review.dimensions.music',
            'review.dimensions.value'
        ]);
    });

    it('drops an id the vertical does not declare', () => {
        const offered = resolveOfferedReviewDimensions({
            vertical: 'experience',
            dimensionIds: ['guide', 'food']
        });

        expect(offered.map((dimension) => dimension.id)).toEqual(['guide']);
    });

    it('offers nothing without a published list', () => {
        expect(resolveOfferedReviewDimensions({ vertical: VERTICAL })).toEqual([]);
    });
});

describe('resolveDimensionAverages (TEST:6.6:2)', () => {
    it('skips a dimension whose key is absent from the aggregate', () => {
        const averages = resolveDimensionAverages({
            vertical: VERTICAL,
            rating: { service: { average: 4, count: 2 } }
        });

        expect(averages.map((dimension) => dimension.id)).toEqual(['service']);
    });

    it('skips a dimension with zero votes', () => {
        const averages = resolveDimensionAverages({
            vertical: VERTICAL,
            rating: {
                food: { average: 5, count: 0 },
                service: { average: 4, count: 1 }
            }
        });

        expect(averages.map((dimension) => dimension.id)).toEqual(['service']);
    });

    it('returns the label key of a voted dimension', () => {
        const averages = resolveDimensionAverages({
            vertical: VERTICAL,
            rating: { value: { average: 3.5, count: 4 } }
        });

        expect(averages).toEqual([
            {
                id: 'value',
                labelKey: 'review.dimensions.value',
                average: 3.5,
                count: 4
            }
        ]);
    });

    it('returns an empty list for an absent or garbage aggregate', () => {
        expect(resolveDimensionAverages({ vertical: VERTICAL })).toEqual([]);
        expect(resolveDimensionAverages({ vertical: VERTICAL, rating: null })).toEqual([]);
        expect(resolveDimensionAverages({ vertical: VERTICAL, rating: 'nope' })).toEqual([]);
        expect(
            resolveDimensionAverages({
                vertical: VERTICAL,
                rating: { food: { average: 'high', count: 2 } }
            })
        ).toEqual([]);
    });

    it('follows the catalog order, not the object key order', () => {
        const averages = resolveDimensionAverages({
            vertical: VERTICAL,
            rating: {
                value: { average: 3, count: 1 },
                ambiance: { average: 4, count: 2 },
                service: { average: 5, count: 3 }
            }
        });

        expect(averages.map((dimension) => dimension.id)).toEqual(['service', 'ambiance', 'value']);
    });
});

describe('defensive parsers', () => {
    it('drops ids and entries that are not shaped like the public payload', () => {
        expect(parseReviewDimensionIds('nope')).toBeUndefined();
        expect(parseReviewDimensionIds([])).toBeUndefined();
        expect(parseReviewDimensionIds(['food', 3, null])).toEqual(['food']);
        expect(parsePublicDimensionRatings({ food: { average: 5, count: -1 } })).toBeUndefined();
        expect(parsePublicDimensionRatings({ food: { average: 5, count: 1.5 } })).toBeUndefined();
    });
});
