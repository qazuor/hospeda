/**
 * Admin "forgot your password?" round trip on the web (HOS-2766 T-071/T-072, AC-14).
 *
 * The admin login links to the web forgot-password page with
 * `?callbackUrl={adminUrl}/auth/signin`. The web accepts it only when its
 * origin is EXACTLY the admin's or the site's (same rule as the API's
 * `reset-password-callback.ts`), then (forgot page) appends it to the reset
 * link it asks Better Auth to mail, and (reset page) uses it as the login to
 * land on.
 */

import { describe, expect, it } from 'vitest';
import {
    appendResetCallbackUrl,
    isAdminResetCallback,
    resolveResetSignInUrl
} from '../../src/lib/auth-reset-callback';

const CTX = {
    siteUrl: 'https://hospeda.com.ar',
    adminUrl: 'https://admin.hospeda.com.ar'
} as const;

/** Local development context: site and admin on their configured ports. */
const DEV_CTX = {
    siteUrl: 'http://localhost:4321',
    adminUrl: 'http://localhost:3000'
} as const;

/** Callbacks a generic `*.hospeda.com.ar` / localhost rule would let through. */
const NOT_EXACT_ORIGINS = [
    'https://staging.hospeda.com.ar/auth/signin',
    'https://evil.hospeda.com.ar/auth/signin',
    'http://admin.hospeda.com.ar/auth/signin',
    'https://admin.hospeda.com.ar:8443/auth/signin'
] as const;

const ADMIN_SIGNIN = 'https://admin.hospeda.com.ar/auth/signin';

describe('appendResetCallbackUrl (forgot-password redirectTo)', () => {
    it('appends a valid admin callback to the reset url', () => {
        const result = appendResetCallbackUrl({
            ...CTX,
            resetPasswordUrl: '/es/auth/reset-password/',
            rawCallbackUrl: ADMIN_SIGNIN
        });

        expect(result).toBe(
            `/es/auth/reset-password/?callbackUrl=${encodeURIComponent(ADMIN_SIGNIN)}`
        );
    });

    it('uses & when the reset url already has a query', () => {
        expect(
            appendResetCallbackUrl({
                ...CTX,
                resetPasswordUrl: '/es/auth/reset-password/?a=1',
                rawCallbackUrl: ADMIN_SIGNIN
            })
        ).toBe(`/es/auth/reset-password/?a=1&callbackUrl=${encodeURIComponent(ADMIN_SIGNIN)}`);
    });

    it('drops a foreign origin and keeps the reset url as is', () => {
        for (const raw of ['https://evil.com/auth/signin', '//evil.com', 'javascript:alert(1)']) {
            expect(
                appendResetCallbackUrl({
                    ...CTX,
                    resetPasswordUrl: '/es/auth/reset-password/',
                    rawCallbackUrl: raw
                }),
                raw
            ).toBe('/es/auth/reset-password/');
        }
    });

    it('drops another hospeda.com.ar subdomain, scheme or port (exact origins only)', () => {
        for (const raw of NOT_EXACT_ORIGINS) {
            expect(
                appendResetCallbackUrl({
                    ...CTX,
                    resetPasswordUrl: '/es/auth/reset-password/',
                    rawCallbackUrl: raw
                }),
                raw
            ).toBe('/es/auth/reset-password/');
        }
    });

    it('accepts the exact site origin', () => {
        const siteSignin = 'https://hospeda.com.ar/es/auth/signin/';
        expect(
            appendResetCallbackUrl({
                ...CTX,
                resetPasswordUrl: '/es/auth/reset-password/',
                rawCallbackUrl: siteSignin
            })
        ).toBe(`/es/auth/reset-password/?callbackUrl=${encodeURIComponent(siteSignin)}`);
    });

    it('in development drops localhost on a port that is neither admin nor site', () => {
        expect(
            appendResetCallbackUrl({
                ...DEV_CTX,
                resetPasswordUrl: '/es/auth/reset-password/',
                rawCallbackUrl: 'http://localhost:9999/auth/signin'
            })
        ).toBe('/es/auth/reset-password/');
    });

    it('in development accepts the configured admin origin on localhost', () => {
        const devAdmin = 'http://localhost:3000/auth/signin';
        expect(
            appendResetCallbackUrl({
                ...DEV_CTX,
                resetPasswordUrl: '/es/auth/reset-password/',
                rawCallbackUrl: devAdmin
            })
        ).toBe(`/es/auth/reset-password/?callbackUrl=${encodeURIComponent(devAdmin)}`);
    });

    it('keeps the reset url as is when there is no callback', () => {
        expect(
            appendResetCallbackUrl({
                ...CTX,
                resetPasswordUrl: '/es/auth/reset-password/',
                rawCallbackUrl: null
            })
        ).toBe('/es/auth/reset-password/');
    });
});

describe('resolveResetSignInUrl (reset-password landing)', () => {
    const fallbackSignInUrl = '/es/auth/signin/';

    it('lands on the validated admin signin', () => {
        expect(
            resolveResetSignInUrl({ ...CTX, rawCallbackUrl: ADMIN_SIGNIN, fallbackSignInUrl })
        ).toBe(ADMIN_SIGNIN);
    });

    it('falls back for another hospeda.com.ar subdomain, scheme or port', () => {
        for (const raw of NOT_EXACT_ORIGINS) {
            expect(
                resolveResetSignInUrl({ ...CTX, rawCallbackUrl: raw, fallbackSignInUrl }),
                raw
            ).toBe(fallbackSignInUrl);
        }
    });

    it('lands on the exact site origin', () => {
        const siteSignin = 'https://hospeda.com.ar/en/auth/signin/';
        expect(
            resolveResetSignInUrl({ ...CTX, rawCallbackUrl: siteSignin, fallbackSignInUrl })
        ).toBe(siteSignin);
    });

    it('in development falls back for localhost on a foreign port, accepts the admin one', () => {
        expect(
            resolveResetSignInUrl({
                ...DEV_CTX,
                rawCallbackUrl: 'http://localhost:9999/auth/signin',
                fallbackSignInUrl
            })
        ).toBe(fallbackSignInUrl);
        expect(
            resolveResetSignInUrl({
                ...DEV_CTX,
                rawCallbackUrl: 'http://localhost:3000/auth/signin',
                fallbackSignInUrl
            })
        ).toBe('http://localhost:3000/auth/signin');
    });

    it('falls back when no admin URL is configured and the callback is not the site', () => {
        expect(
            resolveResetSignInUrl({
                siteUrl: CTX.siteUrl,
                adminUrl: undefined,
                rawCallbackUrl: ADMIN_SIGNIN,
                fallbackSignInUrl
            })
        ).toBe(fallbackSignInUrl);
    });

    it('falls back to the web signin for a foreign or missing callback', () => {
        for (const raw of ['https://evil.com/auth/signin', '//evil.com', null, '']) {
            expect(
                resolveResetSignInUrl({ ...CTX, rawCallbackUrl: raw, fallbackSignInUrl }),
                String(raw)
            ).toBe(fallbackSignInUrl);
        }
    });
});

describe('isAdminResetCallback (HOS-3118)', () => {
    it('is true only for the exact admin origin', () => {
        expect(isAdminResetCallback({ ...CTX, rawCallbackUrl: ADMIN_SIGNIN })).toBe(true);
        expect(
            isAdminResetCallback({
                ...DEV_CTX,
                rawCallbackUrl: 'http://localhost:3000/auth/signin'
            })
        ).toBe(true);
    });

    it('is false for a web callback, an absent one or an untrusted one', () => {
        const raws = [
            'https://hospeda.com.ar/es/auth/signin/',
            null,
            undefined,
            '',
            'https://evil.com/auth/signin',
            '//evil.com',
            'javascript:alert(1)',
            ...NOT_EXACT_ORIGINS
        ];
        for (const raw of raws) {
            expect(isAdminResetCallback({ ...CTX, rawCallbackUrl: raw }), String(raw)).toBe(false);
        }
    });

    it('is false when no admin URL is configured or it shares the site origin', () => {
        expect(
            isAdminResetCallback({
                siteUrl: CTX.siteUrl,
                adminUrl: undefined,
                rawCallbackUrl: ADMIN_SIGNIN
            })
        ).toBe(false);
        expect(
            isAdminResetCallback({
                siteUrl: CTX.siteUrl,
                adminUrl: CTX.siteUrl,
                rawCallbackUrl: 'https://hospeda.com.ar/es/auth/signin/'
            })
        ).toBe(false);
    });
});
