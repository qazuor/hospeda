/**
 * @file admin-origin-guard.test.ts
 * @description HOS-2766 I-2: the origin decision that keeps a page on the web
 * origin from using a staff member's admin session. The admin cookie is set
 * on the apex domain, so the browser attaches it to a request from the web
 * origin too; the API refuses to act on it when `Origin` is not the admin's.
 */

import { describe, expect, it } from 'vitest';
import { isOriginRefusedForAdmin, resolveAdminOrigin } from '../../src/lib/admin-origin-guard';

const ADMIN = 'https://admin.hospeda.com.ar';

describe('resolveAdminOrigin', () => {
    it.each([
        ['https://admin.hospeda.com.ar', 'https://admin.hospeda.com.ar'],
        ['https://admin.hospeda.com.ar/', 'https://admin.hospeda.com.ar'],
        ['https://admin.hospeda.com.ar/some/path?x=1', 'https://admin.hospeda.com.ar'],
        ['HTTPS://ADMIN.Hospeda.com.ar', 'https://admin.hospeda.com.ar'],
        ['http://localhost:3000', 'http://localhost:3000'],
        ['https://admin.hospeda.com.ar:443', 'https://admin.hospeda.com.ar']
    ])('normalises %s to %s', (adminUrl, expected) => {
        expect(resolveAdminOrigin({ adminUrl })).toBe(expected);
    });

    it.each([
        [undefined],
        [''],
        ['not a url'],
        ['ftp://x']
    ])('returns null for an unusable value (%j)', (adminUrl) => {
        expect(resolveAdminOrigin({ adminUrl })).toBeNull();
    });
});

describe('isOriginRefusedForAdmin', () => {
    it('accepts the admin origin', () => {
        expect(isOriginRefusedForAdmin({ originHeader: ADMIN, adminOrigin: ADMIN })).toBe(false);
    });

    it('accepts the admin origin regardless of case', () => {
        expect(
            isOriginRefusedForAdmin({
                originHeader: 'https://ADMIN.hospeda.com.ar',
                adminOrigin: ADMIN
            })
        ).toBe(false);
    });

    it.each([
        [undefined],
        [null]
    ])('accepts a request with no Origin header (%j)', (originHeader) => {
        expect(isOriginRefusedForAdmin({ originHeader, adminOrigin: ADMIN })).toBe(false);
    });

    it.each([
        ['the web origin', 'https://hospeda.com.ar'],
        ['the literal null origin', 'null'],
        ['an empty header', ''],
        ['a port mismatch', 'https://admin.hospeda.com.ar:8443'],
        ['a scheme mismatch', 'http://admin.hospeda.com.ar'],
        ['a path on the admin origin', 'https://admin.hospeda.com.ar/x'],
        ['a trailing slash on the admin origin', 'https://admin.hospeda.com.ar/'],
        ['a look-alike host', 'https://admin.hospeda.com.ar.evil.example'],
        ['a mobile deep link', 'hospeda://']
    ])('refuses %s', (_label, originHeader) => {
        expect(isOriginRefusedForAdmin({ originHeader, adminOrigin: ADMIN })).toBe(true);
    });

    it('fails closed when the admin origin cannot be resolved and an Origin is sent', () => {
        expect(isOriginRefusedForAdmin({ originHeader: ADMIN, adminOrigin: null })).toBe(true);
        expect(isOriginRefusedForAdmin({ originHeader: undefined, adminOrigin: null })).toBe(false);
    });
});
