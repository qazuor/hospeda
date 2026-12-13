/**
 * Unit tests for `resolveResetEmailCallbackUrl` (HOS-2766 T-069, AC-14).
 *
 * Better Auth hands `sendResetPassword` a url shaped
 * `${baseURL}/reset-password/${token}?callbackURL=${redirectTo}`. When the
 * reset was requested from the admin login, `redirectTo` is the web
 * reset page carrying its own `callbackUrl` back to the admin signin. The
 * function extracts that nested callback and keeps it only when its origin is
 * EXACTLY the admin's or the site's.
 */

import { describe, expect, it } from 'vitest';
import { resolveResetEmailCallbackUrl } from '../../src/lib/reset-password-callback';

const SITE = 'https://hospeda.com.ar';
const ADMIN = 'https://admin.hospeda.com.ar';
const API = 'https://api.hospeda.com.ar/api/auth';

const baUrl = (redirectTo: string): string =>
    `${API}/reset-password/tok-123?callbackURL=${encodeURIComponent(redirectTo)}`;

const webReset = (callbackUrl: string, base = SITE): string =>
    `${base}/es/auth/reset-password/?callbackUrl=${encodeURIComponent(callbackUrl)}`;

describe('resolveResetEmailCallbackUrl', () => {
    it('accepts a callback on the admin origin', () => {
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: baUrl(webReset(`${ADMIN}/auth/signin`)),
                siteUrl: SITE,
                adminUrl: `${ADMIN}/`
            })
        ).toBe(`${ADMIN}/auth/signin`);
    });

    it('accepts a callback on the site origin', () => {
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: baUrl(webReset(`${SITE}/es/auth/signin/`)),
                siteUrl: SITE,
                adminUrl: ADMIN
            })
        ).toBe(`${SITE}/es/auth/signin/`);
    });

    it('resolves a relative redirectTo against the site', () => {
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: baUrl(
                    `/es/auth/reset-password/?callbackUrl=${encodeURIComponent(`${ADMIN}/auth/signin`)}`
                ),
                siteUrl: SITE,
                adminUrl: ADMIN
            })
        ).toBe(`${ADMIN}/auth/signin`);
    });

    it('drops a callback on any other origin (subdomains and look-alikes included)', () => {
        for (const callback of [
            'https://evil.com/auth/signin',
            'https://staging.hospeda.com.ar/x',
            'https://admin.hospeda.com.ar.evil.com/',
            'http://admin.hospeda.com.ar/auth/signin',
            'javascript:alert(1)',
            '//admin.hospeda.com.ar/auth/signin'
        ]) {
            expect(
                resolveResetEmailCallbackUrl({
                    baResetUrl: baUrl(webReset(callback)),
                    siteUrl: SITE,
                    adminUrl: ADMIN
                }),
                callback
            ).toBeNull();
        }
    });

    it('returns null for a malformed url', () => {
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: 'not a url',
                siteUrl: SITE,
                adminUrl: ADMIN
            })
        ).toBeNull();
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: baUrl(webReset(`${ADMIN}/auth/signin`)),
                siteUrl: 'nope',
                adminUrl: 'nope'
            })
        ).toBeNull();
    });

    it('returns null when there is no callback at either level', () => {
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: `${API}/reset-password/tok-123`,
                siteUrl: SITE,
                adminUrl: ADMIN
            })
        ).toBeNull();
        expect(
            resolveResetEmailCallbackUrl({
                baResetUrl: baUrl(`${SITE}/es/auth/reset-password/`),
                siteUrl: SITE,
                adminUrl: ADMIN
            })
        ).toBeNull();
    });
});

describe('buildResetPasswordEmailUrl', () => {
    it('appends the accepted callback to the web reset link', async () => {
        const { buildResetPasswordEmailUrl } = await import(
            '../../src/lib/reset-password-callback'
        );
        const link = buildResetPasswordEmailUrl({
            token: 'tok 1',
            baResetUrl: baUrl(webReset(`${ADMIN}/auth/signin`)),
            siteUrl: `${SITE}/`,
            adminUrl: ADMIN
        });

        const url = new URL(link);
        expect(`${url.origin}${url.pathname}`).toBe(`${SITE}/es/auth/reset-password`);
        expect(url.searchParams.get('token')).toBe('tok 1');
        expect(url.searchParams.get('callbackUrl')).toBe(`${ADMIN}/auth/signin`);
    });

    it('keeps the pre-HOS-2766 link when no callback is accepted', async () => {
        const { buildResetPasswordEmailUrl } = await import(
            '../../src/lib/reset-password-callback'
        );
        expect(
            buildResetPasswordEmailUrl({
                token: 'tok',
                baResetUrl: baUrl(webReset('https://evil.com/')),
                siteUrl: SITE,
                adminUrl: ADMIN
            })
        ).toBe(`${SITE}/es/auth/reset-password?token=tok`);
    });
});
