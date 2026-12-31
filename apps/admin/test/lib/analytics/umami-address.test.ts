/** Umami never receives what a person typed in a filter of the admin (HOS-3250). */

import { REDACTED_SEARCH_VALUE } from '@repo/utils';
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
    it('should hide a value with the text the rest of the platform uses', () => {
        expect(cleanUmamiAddress({ value: '/list?q=ana' })).toBe(
            `/list?q=${REDACTED_SEARCH_VALUE}`
        );
    });

    it.each(TYPED)('should hide the value of %s and keep its name', (name) => {
        expect(cleanUmamiAddress({ value: `/list?${name}=ana%40example.test&page=2` })).toBe(
            `/list?${name}=[oculto]&page=2`
        );
    });

    it('should keep the page and the values of its controls', () => {
        const value =
            'https://admin.test/clientes/usuarios?page=2&pageSize=20&sort=name%3Aasc&status=ACTIVE&view=grid';
        expect(cleanUmamiAddress({ value })).toBe(value);
        expect(cleanUmamiAddress({ value: '/list?sort=createdAt:desc' })).toBe(
            '/list?sort=createdAt:desc'
        );
        expect(cleanUmamiAddress({ value: '/list?sort=is24h:asc' })).toBe('/list?sort=is24h:asc');
    });

    it.each([
        'page',
        'pageSize',
        'sort',
        'status',
        'view',
        'tab'
    ])('should hide a value that no control writes in %s', (name) => {
        for (const typed of ['ana%40example.test', 'ana@example.test', 'Ana%20Perez', '2?q=ana']) {
            expect(cleanUmamiAddress({ value: `/list?${name}=${typed}` })).toBe(
                `/list?${name}=[oculto]`
            );
        }
    });

    it.each([
        ['/pendientes', '/pendientes'],
        ['', ''],
        ['/list?', '/list?'],
        ['/list?ana%40example.test', '/list?[oculto]'],
        ['/list?q=a=b', '/list?q=[oculto]'],
        ['/list?page=1#q=ana', '/list?page=1']
    ])('should turn %s into %s', (value, expected) => {
        expect(cleanUmamiAddress({ value })).toBe(expected);
    });
});
