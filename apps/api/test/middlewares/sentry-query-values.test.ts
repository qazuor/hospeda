/**
 * @file sentry-query-values.test.ts
 * @description HOS-3617: every thrown 5xx is reported, so whatever `sentryMiddleware`
 * puts on the scope now travels. Runs the real middleware, both error formatters, the
 * real SDK and the real `applyBeforeSend`, and asserts no query value survives.
 */
import type { ErrorEvent } from '@sentry/node';
import * as Sentry from '@sentry/node';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/node', async (importOriginal) => await importOriginal());

import { applyBeforeSend } from '../../src/lib/sentry';
import { createErrorHandler } from '../../src/middlewares/response';
import { queryParamNames, sentryMiddleware } from '../../src/middlewares/sentry';
import { handleRouteError } from '../../src/utils/response-helpers';

const QUERY =
    '?code=secret-code&state=secret-state&token=secret-token&email=ana%40example.com&secret-bare&secret%20x=1';
const VALUES = /secret-|ana(?:@|%40)example/;

describe('query values never reach Sentry on a 5xx (HOS-3617)', () => {
    const events: ErrorEvent[] = [];

    beforeEach(() => {
        events.length = 0;
        Sentry.init({
            dsn: 'https://public@o1.ingest.sentry.io/1',
            defaultIntegrations: false,
            transport: () => ({ send: async () => ({}), flush: async () => true }),
            beforeSend: (event, hint) => {
                const sent = applyBeforeSend(event, hint);
                if (sent) {
                    events.push(sent);
                }
                return null;
            }
        });
    });

    it.each(['/factory', '/global'])('%s reports the parameter names only', async (path) => {
        // Arrange
        const app = new Hono();
        app.use(sentryMiddleware());
        app.onError(createErrorHandler());
        app.get('/factory', (c) => handleRouteError(new Error('boom'), c));
        app.get('/global', () => {
            throw new Error('boom');
        });

        // Act
        const response = await Sentry.withIsolationScope(() => app.request(`${path}${QUERY}`));
        await Sentry.flush(1000);

        // Assert
        expect(response.status).toBe(500);
        expect(events).toHaveLength(1);
        expect(JSON.stringify(events[0])).not.toMatch(VALUES);
        expect(events[0]?.contexts?.request).toMatchObject({
            method: 'GET',
            url: path,
            queryParams: ['code', 'state', 'token', 'email']
        });
    });
});

describe('queryParamNames', () => {
    it.each([
        ['/x', []],
        ['/x?', []],
        ['/x?page=2&sort_by=name&page=3#a=b', ['page', 'sort_by']],
        ['/x?q=a?b=c&f.g-h=', ['q', 'f.g-h']],
        ['/x?eyJhbGciOi', []],
        ['/x?ana%40example.com=1&a[]=2&=3', []],
        [`/x?${'a'.repeat(41)}=1&${'b'.repeat(40)}=1`, ['b'.repeat(40)]]
    ])('%s', (url, expected) => {
        expect(queryParamNames(url)).toEqual(expected);
    });
});
