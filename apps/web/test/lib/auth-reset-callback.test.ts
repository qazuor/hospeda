/**
 * Admin "forgot your password?" round trip on the web (HOS-2766 T-071/T-072, AC-14).
 *
 * The admin login links to the web forgot-password page with
 * `?callbackUrl={adminUrl}/auth/signin`. The web validates it with
 * `validateCallbackUrl` and (forgot page) appends it to the reset link it asks
 * Better Auth to mail, then (reset page) uses it as the login to land on.
 */

import { describe, expect, it } from 'vitest';
import { appendResetCallbackUrl } from '../../src/lib/auth-reset-callback';

const CTX = {
    siteUrl: 'https://hospeda.com.ar',
    adminUrl: 'https://admin.hospeda.com.ar',
    isProduction: true
} as const;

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
