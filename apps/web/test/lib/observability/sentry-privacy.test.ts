/**
 * @file sentry-privacy.test.ts
 * @description Pins the Sentry v11 privacy policy for the web app (HOS-1892).
 */

import { describe, expect, it } from 'vitest';
import {
    isReplayExcludedPath,
    SENTRY_DATA_COLLECTION,
    scrubSentryBreadcrumb,
    scrubSentryEvent,
    scrubSentrySpan
} from '../../../src/lib/observability/sentry-privacy';

const asEvent = <T extends Record<string, unknown>>(value: T): T => value;

describe('SENTRY_DATA_COLLECTION', () => {
    it('collects no cookies, bodies, user info or DB/queue data', () => {
        expect(SENTRY_DATA_COLLECTION.cookies).toBe(false);
        expect(SENTRY_DATA_COLLECTION.userInfo).toBe(false);
        expect(SENTRY_DATA_COLLECTION.httpBodies).toEqual([]);
        expect(SENTRY_DATA_COLLECTION.databaseQueryData).toBe(false);
        expect(SENTRY_DATA_COLLECTION.queues).toBe(false);
        expect(SENTRY_DATA_COLLECTION.genAI).toEqual({ inputs: false, outputs: false });
    });

    it('collects no URL query params at all', () => {
        expect(SENTRY_DATA_COLLECTION.urlQueryParams).toEqual({ allow: [] });
    });

    it('denies auth and cookie headers in both directions', () => {
        const { request, response } = SENTRY_DATA_COLLECTION.httpHeaders;
        for (const name of ['authorization', 'cookie', 'token', 'api-key']) {
            expect(request.deny).toContain(name);
            expect(response.deny).toContain(name);
        }
        expect(response.deny).toContain('set-cookie');
    });
});

describe('scrubSentryEvent', () => {
    it('strips query_string, query and fragment from the request url', () => {
        const result = scrubSentryEvent(
            asEvent({
                request: {
                    url: 'https://hospeda.com.ar/es/auth/callback?code=abc&state=x#frag',
                    query_string: 'code=abc&state=x'
                }
            })
        );

        expect(result.request).toEqual({ url: 'https://hospeda.com.ar/es/auth/callback' });
    });

    it('never keeps the personal stats token of the page url or its query (HOS-3217 F2)', () => {
        const token = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
        const result = scrubSentryEvent(
            asEvent({
                request: {
                    url: `https://hospeda.com.ar/es/estadisticas/?acceso=${token}&rango=last30d`,
                    query_string: `acceso=${token}&rango=last30d`
                }
            })
        );

        expect(JSON.stringify(result)).not.toContain(token);
        expect(result.request).toEqual({ url: 'https://hospeda.com.ar/es/estadisticas/' });
    });

    it('removes credential headers regardless of casing and keeps the rest', () => {
        const result = scrubSentryEvent(
            asEvent({
                request: {
                    url: 'https://hospeda.com.ar/',
                    headers: {
                        Authorization: 'Bearer x',
                        cookie: 'sid=1',
                        'X-Auth-Token': 't',
                        'user-agent': 'ua'
                    }
                }
            })
        );

        expect(result.request?.headers).toEqual({ 'user-agent': 'ua' });
    });

    it('leaves events without a request untouched', () => {
        const event = asEvent({ message: 'boom' });

        expect(scrubSentryEvent(event)).toEqual({ message: 'boom' });
    });
});

describe('personal stats link in the URL (HOS-3217 F2)', () => {
    const TOKEN = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

    it.each([
        ['fragment', `#acceso=${TOKEN}`],
        ['query', `?acceso=${TOKEN}`]
    ])('scrubs a navigation breadcrumb (%s form)', (_form, suffix) => {
        const breadcrumb = scrubSentryBreadcrumb({
            category: 'navigation',
            data: {
                from: `/es/estadisticas/${suffix}`,
                to: `https://hospeda.com.ar/es/estadisticas/${suffix}&rango=last7d`
            }
        });

        expect(JSON.stringify(breadcrumb)).not.toContain(TOKEN);
        expect(breadcrumb.data).toEqual({
            from: '/es/estadisticas/',
            to: 'https://hospeda.com.ar/es/estadisticas/'
        });
    });

    it('scrubs the url of a fetch breadcrumb and keeps unrelated data', () => {
        const breadcrumb = scrubSentryBreadcrumb({
            category: 'fetch',
            data: { url: `https://api.test/x?acceso=${TOKEN}`, status_code: 404 }
        });

        expect(breadcrumb.data).toEqual({ url: 'https://api.test/x', status_code: 404 });
    });

    it('leaves a breadcrumb without data alone', () => {
        expect(scrubSentryBreadcrumb({ message: 'hi' })).toEqual({ message: 'hi' });
    });

    it('scrubs a span description and its url attributes', () => {
        const span = scrubSentrySpan({
            description: `GET https://hospeda.com.ar/es/estadisticas/?acceso=${TOKEN}`,
            data: {
                url: `https://hospeda.com.ar/es/estadisticas/#acceso=${TOKEN}`,
                'http.url': `https://hospeda.com.ar/es/estadisticas/?acceso=${TOKEN}`,
                'http.query': `acceso=${TOKEN}`,
                'http.fragment': `acceso=${TOKEN}`,
                'http.method': 'GET'
            }
        });

        expect(JSON.stringify(span)).not.toContain(TOKEN);
        expect(span.description).toBe('GET https://hospeda.com.ar/es/estadisticas/');
        expect(span.data).toEqual({
            url: 'https://hospeda.com.ar/es/estadisticas/',
            'http.url': 'https://hospeda.com.ar/es/estadisticas/',
            'http.method': 'GET'
        });
    });

    it('scrubs the spans a transaction carries', () => {
        const event = scrubSentryEvent({
            spans: [{ description: `GET /es/estadisticas/?acceso=${TOKEN}` }]
        } as { request?: object });

        expect(JSON.stringify(event)).not.toContain(TOKEN);
    });

    it('excludes session replay from the stats page, in every locale, and nowhere else', () => {
        for (const lang of ['es', 'en', 'pt']) {
            expect(isReplayExcludedPath(`/${lang}/estadisticas/`)).toBe(true);
            expect(isReplayExcludedPath(`/${lang}/estadisticas`)).toBe(true);
        }
        expect(isReplayExcludedPath('/es/alojamientos/')).toBe(false);
        expect(isReplayExcludedPath('/es/estadisticas-de-uso/')).toBe(false);
    });

    it('excludes session replay where the URL carries the email, in every locale', () => {
        for (const lang of ['es', 'en', 'pt']) {
            expect(isReplayExcludedPath(`/${lang}/newsletter/confirma-tu-email/`)).toBe(true);
            expect(isReplayExcludedPath(`/${lang}/newsletter/confirma-tu-email`)).toBe(true);
        }
        expect(isReplayExcludedPath('/es/newsletter/confirmado/')).toBe(false);
        expect(isReplayExcludedPath('/es/newsletter/confirma-tu-email-x/')).toBe(false);
    });

    it('excludes session replay from every auth page, where tokens ride in the URL', () => {
        const pages = ['reset-password', 'verify-email', 'signin', 'signup', 'forgot-password'];
        for (const lang of ['es', 'en', 'pt']) {
            for (const page of pages) {
                expect(isReplayExcludedPath(`/${lang}/auth/${page}/`)).toBe(true);
            }
            expect(isReplayExcludedPath(`/${lang}/auth`)).toBe(true);
        }
        expect(isReplayExcludedPath('/es/autores/')).toBe(false);
        expect(isReplayExcludedPath('/es/mi-cuenta/auth/')).toBe(false);
    });
});
