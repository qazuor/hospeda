import { describe, expect, it } from 'vitest';
import { redactSearchParams } from '../src/index';

describe('redactSearchParams (HOS-4222)', () => {
    it.each([
        ['/users?search=ana%40example.com', '/users?search=[oculto]'],
        ['/users?page=2&q=Ana&sort=name', '/users?page=2&q=[oculto]&sort=name'],
        ['https://api.test/x?email=a@b.com#top', 'https://api.test/x?email=[oculto]#top'],
        ['/bookings?guestEmail=a@b.com&page=1', '/bookings?guestEmail=[oculto]&page=1'],
        ['/subscribers?emailSearch=ana', '/subscribers?emailSearch=[oculto]'],
        ['/campaigns?titleSearch=ana', '/campaigns?titleSearch=[oculto]'],
        [
            '/organizers?workEmail=a@b.com&phone=1155',
            '/organizers?workEmail=[oculto]&phone=[oculto]'
        ],
        ['/users?SEARCH=Ana', '/users?SEARCH=[oculto]'],
        ['/users?%73earch=Ana', '/users?%73earch=[oculto]'],
        ['/users?search=Ana&search=Luis', '/users?search=[oculto]&search=[oculto]'],
        ["/users?search=O'Neill", '/users?search=[oculto]'],
        ['/users?search=a=b', '/users?search=[oculto]'],
        ['search=Ana&page=1', 'search=[oculto]&page=1'],
        [
            'GET https://api.test/x?search=Ana 500 12ms',
            'GET https://api.test/x?search=[oculto] 500 12ms'
        ]
    ])('%s -> %s', (value, expected) => {
        expect(redactSearchParams({ value })).toBe(expected);
    });

    it.each([
        '/users?page=2&sort=name',
        '/research?researchId=1&emailVerified=true&faq=2',
        '/search/email',
        '/users?%E0%A4%A=1',
        ''
    ])('leaves %j as it is', (value) => {
        expect(redactSearchParams({ value })).toBe(value);
    });
});
