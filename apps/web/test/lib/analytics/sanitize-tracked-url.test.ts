/**
 * @file sanitize-tracked-url.test.ts
 * @description HOS-3216 security review: no credential or email reaches Umami
 * through a URL or a referrer, whichever request carries it.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    DENIED_QUERY_PARAMS,
    REDACTED_PATH_SEGMENT,
    sanitizeTrackedUrl,
    TOKEN_PATH_RULES,
    TRACKED_ERROR_CODES
} from '@/lib/analytics/sanitize-tracked-url';
import { umamiBeforeSend } from '@/lib/analytics/umami-before-send';
import authUi from '../../../../../packages/i18n/src/locales/es/auth-ui.json';

/**
 * Independent copy of the params that MUST be removed. If someone drops one from
 * `DENIED_QUERY_PARAMS`, its case below fails (mutation check).
 */
const MUST_STRIP = [
    'token',
    't',
    'code',
    'email',
    'login_hint',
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
    'merchant_order_id',
    'claim',
    'lead',
    'pregunta',
    'respuesta',
    'mensaje',
    'message',
    'error',
    'error_description',
    'referral',
    'latitude',
    'longitude',
    'lat',
    'lng',
    'long',
    'lon',
    'url',
    'description',
    'title',
    'stack'
] as const;

describe('sanitizeTrackedUrl on the stats page (HOS-3217 F2)', () => {
    it('drops the personal token and keeps the shared view params', () => {
        const token = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
        const out = sanitizeTrackedUrl({
            url: `https://hospeda.test/es/estadisticas/?acceso=${token}&rango=last30d&vertical=venue`
        });
        expect(out).toBe('https://hospeda.test/es/estadisticas/?rango=last30d&vertical=venue');
        expect(out).not.toContain(token);
    });

    it('never carries a token placed in the fragment form', () => {
        const token = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
        const out = sanitizeTrackedUrl({
            url: `https://hospeda.test/es/estadisticas/?rango=last7d#acceso=${token}`
        });
        expect(out).not.toContain(token);
    });
});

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
        ['components/billing/StripMercadoPagoReturnParams.astro', 'preapproval_id'],
        ['pages/[lang]/mi-cuenta/aliados/index.astro', 'claim'],
        ['pages/[lang]/mi-cuenta/aliados/index.astro', 'lead']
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

describe('risky values (defence in depth)', () => {
    it('drops a param whose value is an absolute URL, whatever its name', () => {
        expect(
            sanitizeTrackedUrl({ url: '/es/x/?foo=https%3A%2F%2Fa.test%2F%3Ftoken%3D1&page=2' })
        ).toBe('/es/x/?page=2');
        expect(sanitizeTrackedUrl({ url: '/es/x/?foo=HTTP://a.test&page=2' })).toBe(
            '/es/x/?page=2'
        );
    });

    it('drops a param whose value embeds a denied param', () => {
        expect(sanitizeTrackedUrl({ url: '/es/x/?foo=a%3D1%26token%3DSECRET&page=2' })).toBe(
            '/es/x/?page=2'
        );
    });

    it('keeps harmless values with an equals sign or a path', () => {
        expect(sanitizeTrackedUrl({ url: '/es/x/?foo=a%3D1&back=%2Fes%2Fhome&page=2' })).toBe(
            '/es/x/?foo=a%3D1&back=%2Fes%2Fhome&page=2'
        );
    });
});

describe('kept on purpose', () => {
    it('keeps `q`, the public search term', () => {
        expect(sanitizeTrackedUrl({ url: '/es/alojamientos/?q=rio' })).toBe(
            '/es/alojamientos/?q=rio'
        );
    });

    it('re-encodes %20 as + (same decoded value)', () => {
        expect(sanitizeTrackedUrl({ url: '/es/x/?q=a%20b&token=1' })).toBe('/es/x/?q=a+b');
    });
});

describe('credential path segments', () => {
    it.each([
        ['/es/guest/messages/SECRET123/', '/es/guest/messages/:token/'],
        ['/guest/messages/SECRET123', '/guest/messages/:token'],
        ['/es/grupo/SECRET123/', '/es/grupo/:token/'],
        ['/grupo/SECRET123/', '/grupo/:token/'],
        ['/pt/guest/messages/SECRET123/?x=1', '/pt/guest/messages/:token/?x=1']
    ])('redacts %s', (input, expected) => {
        expect(sanitizeTrackedUrl({ url: input })).toBe(expected);
        expect(sanitizeTrackedUrl({ url: `https://hospeda.test${input}` })).toBe(
            `https://hospeda.test${expected}`
        );
    });

    it('keeps the static pages of the same route', () => {
        for (const page of ['request-access', 'verify-expired']) {
            const url = `/es/guest/messages/${page}/`;
            expect(sanitizeTrackedUrl({ url })).toBe(url);
        }
    });

    it('does not touch unrelated paths that merely contain the word', () => {
        const url = '/es/alojamientos/grupo/';
        expect(sanitizeTrackedUrl({ url })).toBe(url);
    });

    it('redacts the referrer and every request through the before-send hook', () => {
        const result = umamiBeforeSend('event', {
            url: '/es/guest/messages/SECRET/',
            referrer: 'https://hospeda.test/es/grupo/SECRET/'
        }) as { url: string; referrer: string };
        expect(result.url).toBe('/es/guest/messages/:token/');
        expect(result.referrer).toBe('https://hospeda.test/es/grupo/:token/');
    });

    it('has a rule for every token route in src/pages (mutation check: drop a rule and this fails)', () => {
        const root = resolve(import.meta.dirname, '../../../src/pages');
        const routes: string[] = [];
        const walk = (dir: string) => {
            for (const entry of readdirSync(dir)) {
                const full = resolve(dir, entry);
                if (statSync(full).isDirectory()) walk(full);
                else if (/\[(token|t|secret|signature|sig|claim)\]/i.test(entry)) {
                    routes.push(full.slice(root.length));
                }
            }
        };
        walk(root);
        expect(routes.length).toBeGreaterThan(0);

        for (const route of routes) {
            const parts = route
                .replace(/\.astro$|\.ts$/, '')
                .split('/')
                .filter(Boolean)
                .filter((p) => p !== '[lang]');
            parts.pop();
            const covered = TOKEN_PATH_RULES.some(
                (rule) => rule.prefix.join('/') === parts.join('/')
            );
            expect(covered, `${route} has no redaction rule`).toBe(true);
            const sample = `/es/${parts.join('/')}/SECRET/`;
            expect(sanitizeTrackedUrl({ url: sample }), route).toContain(REDACTED_PATH_SEGMENT);
        }
    });
});

describe('param name fail-safe', () => {
    it.each([
        'reset_token',
        'claimId',
        'x-Signature',
        'userPassword',
        'my_secret'
    ])('drops `%s` by fragment', (param) => {
        expect(sanitizeTrackedUrl({ url: `/es/x/?${param}=1&page=2` })).toBe('/es/x/?page=2');
    });
});

describe('sanitizeTrackedUrl and the auth `error` code', () => {
    it.each(TRACKED_ERROR_CODES)('keeps the known code %s', (code) => {
        const url = `/es/auth/signin/?error=${code}`;
        expect(sanitizeTrackedUrl({ url })).toBe(url);
    });

    it.each([
        'something_else',
        'ACCESS_DENIED',
        'El+pago+de+Juan+falló',
        'juan.perez%40example.com',
        'access_denied+juan@example.com',
        ''
    ])('drops the unknown value %j', (value) => {
        expect(sanitizeTrackedUrl({ url: `/es/auth/signin/?error=${value}&page=2` })).toBe(
            '/es/auth/signin/?page=2'
        );
    });

    it('drops every `error` when any repeated value is unknown', () => {
        expect(sanitizeTrackedUrl({ url: '/es/x/?error=access_denied&error=free+text' })).toBe(
            '/es/x/'
        );
    });

    it('keeps `error_description` out even next to a known code', () => {
        expect(
            sanitizeTrackedUrl({
                url: '/es/auth/signin/?error=access_denied&error_description=x%40y.com'
            })
        ).toBe('/es/auth/signin/?error=access_denied');
    });

    it('covers every OAuth code the sign-in banner has a message for', () => {
        expect(TRACKED_ERROR_CODES).toEqual(
            expect.arrayContaining(Object.keys(authUi.signIn.errors.oauth))
        );
    });
});
