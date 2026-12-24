/**
 * @file sanitize-tracked-url.test.ts
 * @description HOS-3216 security review: no credential or email reaches Umami
 * through a URL or a referrer, whichever request carries it.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DENIED_QUERY_PARAMS, sanitizeTrackedUrl } from '@/lib/analytics/sanitize-tracked-url';
import { umamiBeforeSend } from '@/lib/analytics/umami-before-send';

/**
 * Independent copy of the params that MUST be removed. If someone drops one from
 * `DENIED_QUERY_PARAMS`, its case below fails (mutation check).
 */
const MUST_STRIP = [
    'token',
    't',
    'code',
    'email',
    'acceso',
    'key',
    'signature',
    'sig',
    'secret',
    'password',
    'otp',
    'access_token',
    'id_token',
    'refresh_token',
    'api_key',
    'state',
    'phone',
    'returnUrl',
    'callbackUrl',
    'redirect',
    'preapproval_id',
    'payment_id',
    'collection_id',
    'external_reference',
    'merchant_order_id'
] as const;

describe('sanitizeTrackedUrl', () => {
    it.each(MUST_STRIP)('removes `%s` and keeps the rest', (param) => {
        expect(
            sanitizeTrackedUrl({ url: `https://hospeda.test/es/x/?page=2&${param}=SECRET&q=sol` })
        ).toBe('https://hospeda.test/es/x/?page=2&q=sol');
    });

    it.each(MUST_STRIP)('removes `%s` case-insensitively', (param) => {
        expect(sanitizeTrackedUrl({ url: `/es/x/?${param.toUpperCase()}=SECRET` })).toBe('/es/x/');
    });

    it('lists every param the test requires (mutation check)', () => {
        for (const param of MUST_STRIP) {
            expect(DENIED_QUERY_PARAMS, param).toContain(param.toLowerCase());
        }
    });

    it('keeps the listing filters and utm params', () => {
        const url =
            '/es/alojamientos/?page=3&q=rio&sortBy=price&minPrice=10&destinationId=abc&utm_source=mail&amenities=wifi&amenities=pileta';
        expect(sanitizeTrackedUrl({ url })).toBe(url);
    });

    it('drops the fragment', () => {
        expect(sanitizeTrackedUrl({ url: '/es/auth/cb/#access_token=abc&x=1' })).toBe(
            '/es/auth/cb/'
        );
    });

    it('removes a repeated param entirely', () => {
        expect(sanitizeTrackedUrl({ url: '/es/x/?token=a&token=b&page=1' })).toBe('/es/x/?page=1');
    });

    it('returns an empty string, never the original, for what it cannot parse', () => {
        expect(sanitizeTrackedUrl({ url: 'http://[bad?token=SECRET' })).toBe('');
    });

    it('leaves an empty input empty', () => {
        expect(sanitizeTrackedUrl({ url: '' })).toBe('');
    });
});

describe('token-bearing pages (HOS-3216 inventory)', () => {
    const WEB_SRC = resolve(import.meta.dirname, '../../../src');
    const read = (path: string) => readFileSync(resolve(WEB_SRC, path), 'utf8');

    it.each([
        ['pages/[lang]/auth/reset-password.astro', 'token'],
        ['pages/[lang]/auth/verify-email.astro', 'token'],
        ['pages/[lang]/avisos/baja/index.astro', 'token'],
        ['pages/[lang]/avisos/reactivar/index.astro', 'token'],
        ['pages/[lang]/correos/baja/index.astro', 'token'],
        ['pages/[lang]/newsletter/baja-resumen.astro', 'token'],
        ['pages/[lang]/newsletter/unsubscribe.astro', 'token'],
        ['pages/[lang]/newsletter/confirma-tu-email.astro', 'email'],
        ['middleware.ts', 't'],
        ['components/newsletter/StripNewsletterToken.astro', 'token'],
        ['components/billing/StripMercadoPagoReturnParams.astro', 'preapproval_id']
    ])('%s reads `%s`, and the sanitizer removes it', (file, param) => {
        expect(read(file)).toContain(param);
        expect(sanitizeTrackedUrl({ url: `/es/p/?${param}=SECRET` })).toBe('/es/p/');
    });
});

describe('umamiBeforeSend (every request: pageview, event, identify)', () => {
    it.each(['event', 'identify'])('sanitizes url and referrer of a `%s`', (type) => {
        const result = umamiBeforeSend(type, {
            website: 'w',
            url: 'https://hospeda.test/es/auth/reset-password/?token=SECRET',
            referrer: 'https://hospeda.test/es/newsletter/confirma-tu-email/?email=a@b.c',
            name: 'x'
        });

        expect(result).toEqual({
            website: 'w',
            url: 'https://hospeda.test/es/auth/reset-password/',
            referrer: 'https://hospeda.test/es/newsletter/confirma-tu-email/',
            name: 'x'
        });
    });

    it('does not mutate its input and passes non-objects through', () => {
        const payload = { url: '/es/?token=a' };
        umamiBeforeSend('event', payload);
        expect(payload.url).toBe('/es/?token=a');
        expect(umamiBeforeSend('event', null)).toBeNull();
        expect(umamiBeforeSend('event', 'x')).toBe('x');
    });
});
