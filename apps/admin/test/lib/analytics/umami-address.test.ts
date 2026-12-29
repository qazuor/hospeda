/** Umami never receives what a person typed in a filter of the admin (HOS-3250). */

import { describe, expect, it } from 'vitest';
import { cleanUmamiAddress } from '@/lib/analytics/umami-address';

/** Every free text filter the admin puts in the address today, and one nobody declared. */
const TYPED = [
    'q',
    'search',
    'guestEmail',
    'category',
    'requestId',
    'userId',
    'path',
    'eventType',
    'actorId',
    'clientId',
    'destinationId',
    'ownerId',
    'model',
    'filterAddedTomorrow'
] as const;

describe('cleanUmamiAddress', () => {
    it.each(TYPED)('should hide the value of %s and keep its name', (name) => {
        expect(cleanUmamiAddress({ value: `/list?${name}=ana%40example.test&page=2` })).toBe(
            `/list?${name}=[oculto]&page=2`
        );
    });

    it('should keep the page and the values of its controls', () => {
        const value =
            'https://admin.test/access/users?page=2&pageSize=20&sort=name&status=ACTIVE&tab=x&view=grid';
        expect(cleanUmamiAddress({ value })).toBe(value);
    });

    it.each([
        ['/dashboard', '/dashboard'],
        ['', ''],
        ['/list?', '/list?'],
        ['/list?ana%40example.test', '/list?[oculto]'],
        ['/list?q=a=b', '/list?q=[oculto]'],
        ['/list?page=1#q=ana', '/list?page=1']
    ])('should turn %s into %s', (value, expected) => {
        expect(cleanUmamiAddress({ value })).toBe(expected);
    });
});
