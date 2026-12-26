/**
 * @file sentry-receipt-header.test.ts
 * @description HOS-2765: the Sentry request context built by the middleware must not
 * carry the emailed receipt credential.
 */
import * as Sentry from '@sentry/node';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sentryMiddleware } from '../../src/middlewares/sentry';

const CREDENTIAL = 'RcptTok_synthetic-credential-0123456789abcdefg';

afterEach(() => vi.restoreAllMocks());

describe('sentryMiddleware request context', () => {
    it('redacts X-Receipt-Token before it reaches setContext', async () => {
        vi.spyOn(Sentry, 'isEnabled').mockReturnValue(true);
        const setContext = vi.spyOn(Sentry, 'setContext').mockImplementation(() => undefined);
        const app = new Hono();
        app.use(sentryMiddleware());
        app.get('/x', (c) => c.text('ok'));

        await app.request('/x', {
            headers: { 'X-Receipt-Token': CREDENTIAL, 'X-Other': 'visible' }
        });

        const context = setContext.mock.calls.find(([name]) => name === 'request')?.[1];
        expect(JSON.stringify(context)).not.toContain(CREDENTIAL);
        expect(JSON.stringify(context)).toContain('visible');
    });

    it('does not add query parameters to the request context', async () => {
        vi.spyOn(Sentry, 'isEnabled').mockReturnValue(true);
        const setContext = vi.spyOn(Sentry, 'setContext').mockImplementation(() => undefined);
        const app = new Hono();
        app.use(sentryMiddleware());
        app.get('/api/v1/admin/commercial-proposals', (c) => c.text('ok'));

        await app.request('/api/v1/admin/commercial-proposals?q=ana%40hotel.com&page=2');

        const context = setContext.mock.calls.find(([name]) => name === 'request')?.[1];
        expect(context).not.toHaveProperty('query');
        expect(JSON.stringify(context)).not.toContain('ana%40hotel.com');
    });
});
