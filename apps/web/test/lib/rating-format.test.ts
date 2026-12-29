import { describe, expect, it } from 'vitest';
import { externalRatingScale, formatRating, roundToHalfStar } from '@/lib/rating-format';

describe('roundToHalfStar', () => {
    it.each([
        [4.8, 5],
        [4.7, 4.5],
        [4.5, 4.5],
        [4.2, 4],
        [Number.NaN, 0]
    ])('rounds %s to %s', (rating, expected) => {
        expect(roundToHalfStar({ rating })).toBe(expected);
    });
});

describe('formatRating', () => {
    it('uses the decimal separator of the page locale', () => {
        expect(formatRating({ value: 4, locale: 'es' })).toBe('4,0');
        expect(formatRating({ value: 4.8, locale: 'pt' })).toBe('4,8');
        expect(formatRating({ value: 4.8, locale: 'en' })).toBe('4.8');
    });
});

describe('externalRatingScale', () => {
    it('reads Booking.com on 10 and Google on 5', () => {
        expect(externalRatingScale({ platform: 'BOOKING', rating: 4 })).toBe(10);
        expect(externalRatingScale({ platform: 'GOOGLE', rating: 4.6 })).toBe(5);
        expect(externalRatingScale({ platform: 'AIRBNB', rating: 4.9 })).toBe(5);
        expect(externalRatingScale({ platform: 'OTHER', rating: 8.2 })).toBe(10);
    });
});
