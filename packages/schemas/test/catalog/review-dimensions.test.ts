import { describe, expect, it } from 'vitest';
import {
    resolveApplicableReviewDimensions,
    validateReviewDimensions
} from '../../src/catalog/review-dimensions.js';

const ids = (vertical: 'venue' | 'experience', businessLines: readonly string[]) =>
    resolveApplicableReviewDimensions({ vertical, businessLines }).map(({ id }) => String(id));

const FOOD = { food: 4, service: 4, ambiance: 4, value: 4 };

describe('resolveApplicableReviewDimensions (HOS-3255)', () => {
    it.each([
        [['food'], ['food', 'service', 'ambiance', 'value']],
        [['nightlife'], ['drinks', 'music', 'service', 'ambiance', 'value']],
        [
            ['food', 'nightlife'],
            ['food', 'drinks', 'music', 'service', 'ambiance', 'value']
        ]
    ])('resolves the venue set of %s without duplicates', (lines, expected) => {
        expect(ids('venue', lines)).toEqual(expected);
    });

    it('gives an experience its four dimensions whatever its lines', () => {
        expect(ids('experience', [])).toEqual(['guide', 'organization', 'safety', 'value']);
    });
});

describe('validateReviewDimensions (HOS-3255)', () => {
    const validate = (rating: unknown, businessLines: readonly string[] = ['food']) =>
        validateReviewDimensions({ vertical: 'venue', businessLines, rating });

    it('accepts the full applicable set', () => {
        expect(validate(FOOD)).toEqual({ ok: true });
    });

    it('rejects a dimension of another business line', () => {
        expect(validate({ ...FOOD, music: 4 })).toEqual({
            ok: false,
            reason: 'DIMENSION_NOT_APPLICABLE',
            field: 'rating.music'
        });
    });

    it('requires every applicable dimension', () => {
        const { value: _value, ...partial } = FOOD;

        expect(validate(partial)).toEqual({
            ok: false,
            reason: 'DIMENSION_REQUIRED',
            field: 'rating.value'
        });
    });

    it('rejects a key outside the vertical by shape', () => {
        expect(validate({ ...FOOD, guide: 4 })).toEqual({
            ok: false,
            reason: 'INVALID_RATING',
            field: 'rating'
        });
    });

    it.each([0, 6, null, 4.5])('rejects a malformed vote (%s) by shape', (food) => {
        expect(validate({ ...FOOD, food })).toEqual({
            ok: false,
            reason: 'INVALID_RATING',
            field: 'rating'
        });
    });
});
