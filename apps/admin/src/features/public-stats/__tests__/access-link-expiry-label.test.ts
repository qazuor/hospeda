/**
 * HOS-3225: the expiry option picks the singular form only for one day.
 */
import { describe, expect, it } from 'vitest';
import { expiryLabel } from '../components/access-link-expiry-label';

const copy = { expiryOption_one: '{{count}} día', expiryOption_other: '{{count}} días' } as const;

describe('expiryLabel', () => {
    it('uses the singular form for one day', () => {
        expect(expiryLabel({ copy, count: 1 })).toBe('1 día');
    });

    it('uses the plural form for any other count', () => {
        expect(expiryLabel({ copy, count: 30 })).toBe('30 días');
        expect(expiryLabel({ copy, count: 0 })).toBe('0 días');
    });
});
