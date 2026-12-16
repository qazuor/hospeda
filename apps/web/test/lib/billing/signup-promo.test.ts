import { describe, expect, it } from 'vitest';
import {
    normalizeSignupPromoCode,
    readSignupPromoRejection,
    SIGNUP_PROMO_REJECTION_KEY
} from '@/lib/billing/signup-promo';

describe('HOS-3104 signup promo helpers', () => {
    it.each([
        ['  save 10 ', 'SAVE10'],
        ['abc', 'ABC']
    ])('normalises %j to %s', (value, expected) => {
        expect(normalizeSignupPromoCode({ value })).toBe(expected);
    });

    it.each(['', '   '])('returns undefined for an empty field %j', (value) => {
        expect(normalizeSignupPromoCode({ value })).toBeUndefined();
    });

    it.each(
        Object.entries(SIGNUP_PROMO_REJECTION_KEY)
    )('maps %s to its message key', (reason, messageKey) => {
        expect(readSignupPromoRejection({ error: { status: 400, reason } })).toEqual({
            reason,
            messageKey
        });
    });

    it.each([
        undefined,
        null,
        {},
        { reason: 'PROVIDER_REJECTED' },
        { reason: 42 },
        { reason: 'toString' }
    ])('ignores a failure that is not a promo refusal: %j', (error) => {
        expect(readSignupPromoRejection({ error })).toBeNull();
    });
});
