/**
 * Nothing that identifies a person leaves for Sentry (HOS-3918, AC-F1-6.11).
 */

import type { Breadcrumb, ErrorEvent, EventHint } from '@sentry/react';
import { describe, expect, it } from 'vitest';
import { ApiError, type ApiErrorCode } from '../../../src/lib/errors/api-error';
import {
    sanitizeBreadcrumb,
    sanitizeEvent,
    sanitizeSpan,
    toKnownErrorCode,
    toRouteTemplate
} from '../../../src/lib/sentry/sanitize-event';

/** What must never appear in what is sent. */
const PERSONAL = ['ana', 'perez', 'tok3n', '11 5555', 'example.com'];

const ORIGIN = 'https://admin.example.com';
const PAGE = `${ORIGIN}/clientes/usuarios/ana-perez?email=ana@example.com&token=tok3n#ana`;
const API_URL = 'https://api.example.com/api/v1/admin/users/ana-perez?token=tok3n';

const expectClean = (value: unknown) => {
    const sent = JSON.stringify(value).toLowerCase();
    for (const text of PERSONAL) expect(sent).not.toContain(text);
};

/** An event as the SDK builds it on a page with personal data in its address. */
const eventOf = (error: Error, extra: Partial<ErrorEvent> = {}): ErrorEvent => ({
    type: undefined,
    transaction: '/clientes/usuarios/ana-perez',
    request: {
        url: PAGE,
        query_string: 'token=tok3n',
        data: 'ana',
        cookies: { session: 'tok3n' },
        headers: { Referer: PAGE, 'User-Agent': 'Firefox' }
    },
    breadcrumbs: [
        { category: 'navigation', data: { from: '/clientes/usuarios', to: PAGE } },
        { category: 'fetch', data: { method: 'GET', url: API_URL } },
        { category: 'ui.click', message: 'button[title="Ana Perez"]' },
        { category: 'console', message: 'Ana Perez' },
        { category: 'sentry.event', message: 'Error: Ana Perez' }
    ],
    tags: { url: PAGE, requestId: 'req-1' },
    extra: { path: '/clientes/usuarios/ana-perez' },
    exception: { values: [{ type: error.name, value: error.message }] },
    ...extra
});

const send = (error: Error, extra?: Partial<ErrorEvent>, hint: EventHint = {}) =>
    sanitizeEvent({
        event: eventOf(error, extra),
        hint: { originalException: error, ...hint }
    });

describe('toRouteTemplate', () => {
    it.each([
        [PAGE, '/clientes/usuarios/:x'],
        ['https://ana:tok3n@admin.example.com/clientes/usuarios', '/clientes/usuarios'],
        ['//admin.example.com/clientes/usuarios', '/clientes/usuarios'],
        [API_URL, '/api/v1/admin/users/:x'],
        [
            '/clientes/usuarios/0b1e7f0c-9e3a-4d0c-8f5e-1a2b3c4d5e6f/edit',
            '/clientes/usuarios/:x/edit'
        ],
        ['/clientes/usuarios/ana%40example.com/', '/clientes/usuarios/:x'],
        ['/clientes/usuarios/:x', '/clientes/usuarios/:x'],
        [`${ORIGIN}?token=tok3n`, '/'],
        ['', '/']
    ])('%s -> %s', (address, route) => {
        expect(toRouteTemplate(address)).toBe(route);
    });
});

describe('toKnownErrorCode', () => {
    it('lets through only the codes of the platform', () => {
        expect(toKnownErrorCode('RATE_LIMITED')).toBe('RATE_LIMITED');
        expect(toKnownErrorCode('ENTITLEMENT_REQUIRED')).toBe('ENTITLEMENT_REQUIRED');
        expect(toKnownErrorCode('ANA_PEREZ')).toBe('UNKNOWN');
        expect(toKnownErrorCode(undefined)).toBe('UNKNOWN');
    });
});

describe('sanitizeBreadcrumb', () => {
    it('keeps the method, the status and the route of a request', () => {
        const clean = sanitizeBreadcrumb({
            category: 'xhr',
            message: 'ana',
            data: { method: 'POST', status_code: 500, url: API_URL, body: 'ana' }
        });

        expect(clean).toEqual({
            category: 'xhr',
            data: { method: 'POST', status_code: 500, url: '/api/v1/admin/users/:x' }
        });
    });

    it('keeps only the category of a click and drops the console', () => {
        const click: Breadcrumb = { category: 'ui.click', message: 'Ana', data: { text: 'Ana' } };

        expect(sanitizeBreadcrumb(click)).toEqual({ category: 'ui.click' });
        expect(sanitizeBreadcrumb({ category: 'console', message: 'Ana' })).toBeNull();
    });
});

describe('sanitizeEvent', () => {
    const apiError = (status = 422) =>
        new ApiError('Ana Perez ya existe', {
            status,
            code: 'ANA_PEREZ' as ApiErrorCode,
            method: 'patch',
            url: API_URL,
            body: { name: 'Ana Perez' },
            details: { phone: '+54 11 5555 1234' }
        });

    it('describes an API error by its status, method and route', () => {
        const error = apiError();
        const event = send(error, {
            extra: {
                body: error.body,
                details: error.details,
                url: API_URL,
                code: error.code,
                nested: { serverMessage: 'Ana Perez', status: 422 }
            },
            contexts: {
                response: { body: 'Ana Perez', status_code: 422 },
                trace: { trace_id: '0123456789', span_id: 's1', data: { url: PAGE } }
            }
        });

        expect(event.exception?.values).toEqual([
            { type: 'ApiError', value: 'API 422 PATCH /api/v1/admin/users/:x' }
        ]);
        expect(event.extra).toEqual({ code: 'UNKNOWN', nested: { status: 422 } });
        expect(event.contexts).toEqual({
            response: { status_code: 422 },
            trace: { trace_id: '0123456789', span_id: 's1' }
        });
        expect(event.tags?.requestId).toBe('req-1');
        expectClean(event);
    });

    it('cleans the page address, the transaction, the headers and the breadcrumbs', () => {
        const event = send(apiError());

        expect(event.transaction).toBe('/clientes/usuarios/:x');
        expect(event.request).toEqual({
            url: '/clientes/usuarios/:x',
            headers: { Referer: '/clientes/usuarios/:x', 'User-Agent': 'Firefox' }
        });
        expect(event.breadcrumbs).toHaveLength(4);
        expect(event.breadcrumbs?.[0]?.data).toEqual({
            from: '/clientes/usuarios',
            to: '/clientes/usuarios/:x'
        });
    });

    it('recognises an API error inside the causes of another one', () => {
        const error = new Error('No se pudo guardar a Ana Perez', { cause: apiError(500) });
        const event = send(error, {
            exception: {
                values: [
                    { type: 'ApiError', value: 'Ana Perez' },
                    { type: 'Error', value: error.message }
                ]
            }
        });

        const text = 'API 500 PATCH /api/v1/admin/users/:x';
        expect(event.exception?.values?.map(({ value }) => value)).toEqual([text, text]);
        expectClean(event);
    });

    it('recognises an API error rebuilt by the error reporter', () => {
        const rebuilt = Object.assign(new Error('Ana Perez ya existe'), { name: 'ApiError' });
        const event = send(rebuilt, {
            extra: {
                apiDetails: { status: 409, code: 'CONFLICT', url: API_URL, method: 'POST' }
            }
        });

        expect(event.exception?.values?.[0]?.value).toBe('API 409 POST /api/v1/admin/users/:x');
        expect(event.extra?.apiDetails).toEqual({ status: 409, code: 'CONFLICT', method: 'POST' });
        expectClean(event);
    });

    it.each([
        'Failed to fetch',
        'Load failed',
        'NetworkError when attempting to fetch resource.'
    ])('describes a request with no answer (%s)', (message) => {
        const event = send(new TypeError(`${message} ${API_URL}`));

        expect(event.exception?.values?.[0]).toEqual({
            type: 'TypeError',
            value: 'Red GET /api/v1/admin/users/:x'
        });
        expectClean(event);
    });

    it('keeps the type, the message and the stack of any other error', () => {
        const error = new TypeError(
            `fetchUser of undefined: ana@example.com +54 9 11 5555-1234 ${PAGE} 0b1e7f0c-9e3a-4d0c-8f5e-123456789012`
        );
        const event = send(error, {
            exception: {
                values: [
                    {
                        type: 'TypeError',
                        value: error.message,
                        stacktrace: {
                            frames: [
                                { filename: '/assets/index-abc.js?v=1', lineno: 3, function: 'go' },
                                { filename: PAGE, lineno: 1 }
                            ]
                        }
                    }
                ]
            }
        });

        expect(event.exception?.values?.[0]).toEqual({
            type: 'TypeError',
            value: 'fetchUser of undefined: [correo] [teléfono] [dirección] 0b1e7f0c-9e3a-4d0c-8f5e-123456789012',
            stacktrace: {
                frames: [
                    { filename: '/assets/index-abc.js', lineno: 3, function: 'go' },
                    { filename: '/clientes/usuarios/:x', lineno: 1 }
                ]
            }
        });
        expectClean(event);
    });

    it('keeps the message of a lazy page that did not load', () => {
        const event = send(
            new TypeError(`Failed to fetch dynamically imported module: ${ORIGIN}/assets/users.js`)
        );

        expect(event.exception?.values?.[0]?.value).toBe(
            'Failed to fetch dynamically imported module: [dirección]'
        );
    });

    it('sends only the id of the user', () => {
        const event = send(new Error('x'), {
            user: {
                id: 'user-1',
                email: 'ana@example.com',
                username: 'Ana Perez',
                ip_address: '1.2.3.4'
            }
        });

        expect(event.user).toEqual({ id: 'user-1' });
    });

    it('sends a minimal event, never the original, when the cleaning fails', () => {
        const event = eventOf(new Error('Ana Perez'));
        const broken = Object.defineProperty(event, 'extra', {
            enumerable: true,
            get: () => {
                throw new Error('unreadable');
            }
        });

        const sent = sanitizeEvent({ event: broken });

        expect(sent.exception).toEqual({ values: [{ type: 'Error' }] });
        expect(sent.tags).toEqual({ requestId: 'req-1' });
        expectClean(sent);
    });
});

describe('sanitizeSpan', () => {
    const spanOf = (name: string, attributes: Record<string, unknown> = {}) =>
        ({ name, span_id: 's1', trace_id: 't1', attributes }) as unknown as Parameters<
            typeof sanitizeSpan
        >[0];

    it('keeps the route of a page load and drops the account besides its id', () => {
        const span = sanitizeSpan(
            spanOf('/clientes/usuarios/ana-perez', {
                'sentry.op': 'pageload',
                'sentry.segment.name': '/clientes/usuarios/ana-perez',
                'url.full': PAGE,
                'url.path': '/clientes/usuarios/ana-perez',
                'url.query': '?token=tok3n',
                'url.fragment': 'ana',
                'user.id': 'user-1',
                'user.email': 'ana@example.com',
                'user.name': 'Ana Perez'
            })
        );

        expect(span).toEqual({
            name: '/clientes/usuarios/:x',
            span_id: 's1',
            trace_id: 't1',
            attributes: {
                'sentry.op': 'pageload',
                'sentry.segment.name': '/clientes/usuarios/:x',
                'url.full': '/clientes/usuarios/:x',
                'url.path': '/clientes/usuarios/:x',
                'user.id': 'user-1'
            }
        });
    });

    it('keeps the method, the route and the status of a request', () => {
        const span = sanitizeSpan(
            spanOf(`GET ${API_URL}`, {
                'http.url': API_URL,
                'http.query': '?token=tok3n',
                'http.request.method': 'GET',
                'http.response.status_code': 404
            })
        );

        expect(span.name).toBe('GET /api/v1/admin/users/:x');
        expect(span.attributes).toEqual({
            'http.url': '/api/v1/admin/users/:x',
            'http.request.method': 'GET',
            'http.response.status_code': 404
        });
    });

    it('takes the texts out of the selector of a clicked element', () => {
        const span = sanitizeSpan(
            spanOf('div > button.row[title="Ana Perez"]', {
                'lcp.element': 'img[alt="Ana Perez"]',
                'user_agent.original': 'Mozilla/5.0 Chrome/120.0.0.0'
            })
        );

        expect(span.name).toBe('div > button.row');
        expect(span.attributes).toEqual({
            'lcp.element': 'img',
            'user_agent.original': 'Mozilla/5.0 Chrome/120.0.0.0'
        });
    });
});
