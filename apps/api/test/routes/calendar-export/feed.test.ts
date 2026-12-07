/**
 * The public secret iCal feed route (HOS-2588): token in the path, one 404 for
 * every miss (before any 304), revalidation with ETag, never shared-cacheable.
 */

import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loggerMiddleware } from '../../../src/middlewares/logger';
import { clearRateLimitStore } from '../../../src/middlewares/rate-limit';
import { createErrorHandler } from '../../../src/middlewares/response';
import {
    publicCalendarExportFeedRoute,
    publicCalendarExportMissingTokenRoute
} from '../../../src/routes/calendar-export/public/feed';
import type { AppBindings } from '../../../src/types';
import { apiLogger } from '../../../src/utils/logger';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../src/services/calendar-export/calendar-export.service', () => ({
    readCalendarExportFeed: mocks.read
}));
vi.mock('../../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            NODE_ENV: 'test',
            API_ENABLE_REQUEST_LOGGING: true,
            HOSPEDA_TESTING_RATE_LIMIT: true,
            HOSPEDA_RATE_LIMIT_BACKEND: 'memory'
        }
    };
});

const TOKEN = 'A'.repeat(43);
const BODY = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
const ETAG = '"abc123"';

function app() {
    // strict:false mirrors createApp, where `/x/` and `/x` are the same path.
    const router = new Hono<AppBindings>({ strict: false });
    router.onError(createErrorHandler());
    router.use(loggerMiddleware);
    router.use((ctx, next) => {
        ctx.set('actor', { id: crypto.randomUUID(), roles: [RoleEnum.GUEST], permissions: [] });
        return next();
    });
    router.route('/api/v1/public/calendar-exports', publicCalendarExportMissingTokenRoute);
    router.route('/api/v1/public/calendar-exports', publicCalendarExportFeedRoute);
    return router;
}

const path = (token = TOKEN, suffix = '.ics') =>
    `/api/v1/public/calendar-exports/${token}${suffix}`;

beforeEach(() => {
    vi.clearAllMocks();
    clearRateLimitStore();
    mocks.read.mockImplementation(async ({ token }: { token: string }) =>
        token === TOKEN ? { kind: 'ok', body: BODY, etag: ETAG } : { kind: 'not_found' }
    );
});

afterEach(() => vi.restoreAllMocks());

describe('GET public calendar-exports/{token}.ics', () => {
    it('serves the calendar without a session, revalidated and never in a shared cache', async () => {
        const response = await app().request(path());

        expect(response.status).toBe(200);
        expect(await response.text()).toBe(BODY);
        expect(response.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
        expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
        expect(response.headers.get('ETag')).toBe(ETAG);
        expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
        expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(mocks.read).toHaveBeenCalledWith({ token: TOKEN });
    });

    it('answers 304 to an unchanged conditional request', async () => {
        const response = await app().request(path(), { headers: { 'If-None-Match': ETAG } });

        expect(response.status).toBe(304);
        expect(response.headers.get('ETag')).toBe(ETAG);
        expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
        expect(await response.text()).toBe('');
    });

    it('serves the full body when the ETag is stale', async () => {
        const response = await app().request(path(), { headers: { 'If-None-Match': '"old"' } });

        expect(response.status).toBe(200);
    });

    it('answers 404, not 304, to an old ETag once the token no longer resolves', async () => {
        mocks.read.mockResolvedValue({ kind: 'not_found' });

        const response = await app().request(path(), { headers: { 'If-None-Match': ETAG } });

        expect(response.status).toBe(404);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('answers every miss with one and the same 404', async () => {
        const caller = app();
        const attempts = [
            path('B'.repeat(43)),
            path('short'),
            path(TOKEN, ''),
            path(TOKEN, '.ical'),
            path(TOKEN, '.ics.ics'),
            '/api/v1/public/calendar-exports/',
            '/api/v1/public/calendar-exports'
        ];
        const bodies: string[] = [];
        for (const attempt of attempts) {
            const response = await caller.request(attempt);
            expect(response.status).toBe(404);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
            expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
            expect(response.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
            bodies.push(JSON.stringify((await response.json()).error));
        }

        expect(new Set(bodies).size).toBe(1);
    });

    it('lets a backend failure surface as a server error, never an empty calendar', async () => {
        mocks.read.mockRejectedValue(new Error('db down'));

        const response = await app().request(path());

        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('BEGIN:VCALENDAR');
    });
});

describe('secret path redaction', () => {
    it('redacts the token from the API access log', async () => {
        const info = vi.spyOn(apiLogger, 'info');
        const response = await app().request(`${path()}?x=1`);

        expect(response.status).toBe(200);
        const logs = JSON.stringify(info.mock.calls);
        expect(logs).toContain('/api/v1/public/calendar-exports/[redacted]?x=1');
        expect(logs).not.toContain(TOKEN);
    });

    it('enforces one rate limit across different feed tokens', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 6));
        const router = app();
        for (let i = 0; i < 60; i += 1) {
            expect((await router.request(path(`B${String(i).padStart(42, '0')}`))).status).toBe(
                404
            );
        }
        expect((await router.request(path())).status).toBe(429);
        expect(mocks.read).toHaveBeenCalledTimes(60);
    });
});
