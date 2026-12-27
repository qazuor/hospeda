/**
 * @file capture-server-error.test.ts
 * @description HOS-3617: which answers reach Sentry, at which level, and that a
 * Sentry failure never escapes. The last block runs the REAL SDK behind both
 * formatters, because "exactly one event" depends on how the SDK treats an error
 * it has already seen, which a mocked `captureException` cannot show.
 */
import type { ErrorEvent } from '@sentry/node';
import * as Sentry from '@sentry/node';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('@sentry/node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@sentry/node')>();
    return { ...actual, captureException: vi.fn(actual.captureException) };
});

import { createErrorHandler } from '../../src/middlewares/response';
import { sentryMiddleware } from '../../src/middlewares/sentry';
import { captureServerError } from '../../src/utils/capture-server-error';
import { apiLogger } from '../../src/utils/logger';
import { handleRouteError } from '../../src/utils/response-helpers';
import { createSimpleRoute } from '../../src/utils/route-factory';

const captureException = vi.mocked(Sentry.captureException);

const contextFor = (path = '/api/v1/admin/users'): Context =>
    ({ req: { method: 'POST', path } }) as unknown as Context;

beforeEach(() => {
    vi.clearAllMocks();
});

describe('captureServerError (HOS-3617)', () => {
    it.each([200, 400, 401, 403, 404, 409, 422, 429, 501])('sends nothing for a %i', (status) => {
        captureServerError({ error: new Error('x'), status, c: contextFor() });

        expect(captureException).not.toHaveBeenCalled();
    });

    it('sends nothing when the status is missing', () => {
        captureServerError({ error: new Error('x'), status: undefined, c: contextFor() });

        expect(captureException).not.toHaveBeenCalled();
    });

    it.each([
        [500, 'error'],
        [502, 'error'],
        [503, 'warning'],
        [504, 'warning'],
        [599, 'error']
    ])('sends a %i at level %s', (status, level) => {
        const error = new Error('x');

        captureServerError({ error, status, c: contextFor() });

        expect(captureException).toHaveBeenCalledTimes(1);
        expect(captureException.mock.calls[0]?.[0]).toBe(error);
        expect(captureException.mock.calls[0]?.[1]).toMatchObject({
            level,
            tags: { http_status: String(status), http_method: 'POST' }
        });
    });

    it('tags the error code when the error has one, and omits the tag otherwise', () => {
        const coded = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });

        captureServerError({ error: coded, status: 500, c: contextFor() });
        captureServerError({ error: new Error('x'), status: 500, c: contextFor() });

        expect(captureException.mock.calls[0]?.[1]).toMatchObject({
            tags: { error_code: 'ECONNREFUSED' }
        });
        expect(captureException.mock.calls[1]?.[1]).toHaveProperty('tags');
        expect(captureException.mock.calls[1]?.[1]).not.toHaveProperty('tags.error_code');
    });

    it('redacts a secret carried in the path', () => {
        captureServerError({
            error: new Error('x'),
            status: 500,
            c: contextFor('/api/v1/public/webhooks/brevo/never-log-me')
        });

        const hint = captureException.mock.calls[0]?.[1];
        expect(hint).toMatchObject({
            contexts: {
                http_error: { status: 500, path: '/api/v1/public/webhooks/brevo/[redacted]' }
            }
        });
        expect(JSON.stringify(hint)).not.toContain('never-log-me');
    });

    it.each([
        ['a string', 'plain failure', 'plain failure'],
        ['an object with a message', { message: 'from object' }, 'from object'],
        ['an object without a message', { a: 1 }, 'Non-Error object thrown'],
        ['undefined', undefined, 'undefined'],
        ['null', null, 'null']
    ])('wraps %s in an Error', (_label, thrown, message) => {
        captureServerError({ error: thrown, status: 500, c: contextFor() });

        const captured = captureException.mock.calls[0]?.[0];
        expect(captured).toBeInstanceOf(Error);
        expect((captured as Error).message).toBe(message);
    });

    it('swallows a Sentry failure and logs it', () => {
        captureException.mockImplementationOnce(() => {
            throw new Error('sentry is down');
        });

        expect(() =>
            captureServerError({ error: new Error('x'), status: 500, c: contextFor() })
        ).not.toThrow();
        expect(apiLogger.warn).toHaveBeenCalledTimes(1);
    });
});

describe('one event per 5xx, through the real SDK (AC-F0-4.1, AC-F0-4.2)', () => {
    const events: ErrorEvent[] = [];

    /** The factory route formats its own error; `/global` reaches `app.onError`. */
    const buildApp = ({ beforeThrow }: { beforeThrow?: (error: Error) => void } = {}) => {
        const fail = (): never => {
            const error = new TypeError('unexpected failure');
            beforeThrow?.(error);
            throw error;
        };
        const app = new Hono();
        app.onError(createErrorHandler());
        app.route(
            '/factory',
            createSimpleRoute({
                method: 'get',
                path: '/boom',
                summary: 'HOS-3617 test route',
                description: 'HOS-3617 test route',
                tags: ['Test'],
                responseSchema: z.object({ ok: z.boolean() }),
                handler: fail,
                options: { skipAuth: true, skipValidation: true }
            })
        );
        app.get('/global/boom', fail);
        return app;
    };

    beforeEach(() => {
        events.length = 0;
        Sentry.init({
            dsn: 'https://public@o1.ingest.sentry.io/1',
            defaultIntegrations: false,
            transport: () => ({ send: async () => ({}), flush: async () => true }),
            beforeSend: (event) => {
                events.push(event);
                return null;
            }
        });
    });

    it.each(['/factory/boom', '/global/boom'])('%s sends one event', async (path) => {
        const response = await buildApp().request(path);
        await Sentry.flush(1000);

        expect(response.status).toBe(500);
        expect(events).toHaveLength(1);
        expect(events[0]?.exception?.values?.[0]).toMatchObject({
            type: 'TypeError',
            value: 'unexpected failure'
        });
        expect(events[0]?.level).toBe('error');
        expect(events[0]?.tags).toMatchObject({ http_status: '500', http_method: 'GET' });
    });

    it.each([
        '/factory/boom',
        '/global/boom'
    ])('%s sends one event when the route had already captured the error', async (path) => {
        const app = buildApp({ beforeThrow: (error) => Sentry.captureException(error) });

        await app.request(path);
        await Sentry.flush(1000);

        expect(captureException).toHaveBeenCalledTimes(2);
        expect(events).toHaveLength(1);
    });

    it.each([
        '/factory/boom',
        '/global/boom'
    ])('%s sends one event when two responses throw the same instance', async (path) => {
        // One cause, one event: intended, see rule R6 in docs/error-contract.md.
        const shared = new TypeError('cached initialization failure');
        const app = buildApp({
            beforeThrow: () => {
                throw shared;
            }
        });

        const first = await app.request(path);
        const second = await app.request(path);
        await Sentry.flush(1000);

        expect([first.status, second.status]).toEqual([500, 500]);
        expect(events).toHaveLength(1);
    });

    it('sends one event per response when the instances differ', async () => {
        const app = buildApp();

        await app.request('/global/boom');
        await app.request('/global/boom');
        await Sentry.flush(1000);

        expect(events).toHaveLength(2);
    });

    it('keeps the level of the FIRST capture, which is why only the formatters capture', async () => {
        const error = new HTTPException(503, { message: 'down' });
        Sentry.captureException(error);

        captureServerError({ error, status: 503, c: contextFor() });
        await Sentry.flush(1000);

        expect(events).toHaveLength(1);
        expect(events[0]?.level).not.toBe('warning');
        expect(events[0]?.tags?.http_status).toBeUndefined();
    });

    it('is the only capturer behind sentryMiddleware, so the level is the final one', async () => {
        const app = new Hono();
        app.use(sentryMiddleware());
        app.onError(createErrorHandler());
        app.get('/factory', (c) => handleRouteError(new HTTPException(503), c));
        app.get('/global', () => {
            throw new HTTPException(503);
        });

        for (const path of ['/factory', '/global']) {
            await app.request(path);
        }
        await Sentry.flush(1000);

        expect(captureException).toHaveBeenCalledTimes(2);
        expect(events.map(({ level }) => level)).toEqual(['warning', 'warning']);
    });
});
