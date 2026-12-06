/**
 * The public secret iCal feed route (HOS-2588): token in the path, one 404 for
 * every miss (before any 304), revalidation with ETag, never shared-cacheable.
 */

import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { publicCalendarExportFeedRoute } from '../../../src/routes/calendar-export/public/feed';
import type { AppBindings } from '../../../src/types';
import { redactSecretPaths } from '../../../src/utils/redact-secret-path';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../src/services/calendar-export/calendar-export.service', () => ({
    readCalendarExportFeed: mocks.read
}));

const TOKEN = 'A'.repeat(43);
const BODY = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
const ETAG = '"abc123"';

function app() {
    const router = new Hono<AppBindings>();
    router.onError(createErrorHandler());
    router.use((ctx, next) => {
        ctx.set('actor', { id: crypto.randomUUID(), roles: [RoleEnum.GUEST], permissions: [] });
        return next();
    });
    router.route('/public/calendar-exports', publicCalendarExportFeedRoute);
    return router;
}

const path = (token = TOKEN, suffix = '.ics') => `/public/calendar-exports/${token}${suffix}`;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.read.mockImplementation(async ({ token }: { token: string }) =>
        token === TOKEN ? { kind: 'ok', body: BODY, etag: ETAG } : { kind: 'not_found' }
    );
});

describe('GET public calendar-exports/{token}.ics', () => {
    it('serves the calendar without a session, revalidated and never in a shared cache', async () => {
        const response = await app().request(path());

        expect(response.status).toBe(200);
        expect(await response.text()).toBe(BODY);
        expect(response.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
        expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
        expect(response.headers.get('ETag')).toBe(ETAG);
        expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(mocks.read).toHaveBeenCalledWith({ token: TOKEN });
    });

    it('answers 304 to an unchanged conditional request', async () => {
        const response = await app().request(path(), { headers: { 'If-None-Match': ETAG } });

        expect(response.status).toBe(304);
        expect(response.headers.get('ETag')).toBe(ETAG);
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
            path(TOKEN, '.ics.ics')
        ];
        const bodies: string[] = [];
        for (const attempt of attempts) {
            const response = await caller.request(attempt);
            expect(response.status).toBe(404);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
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
    it('redacts the token, with its suffix, from a logged path', () => {
        const redacted = redactSecretPaths({
            value: `GET /api/v1/public/calendar-exports/${TOKEN}.ics?x=1`
        });

        expect(redacted).toBe('GET /api/v1/public/calendar-exports/[redacted]?x=1');
        expect(redacted).not.toContain(TOKEN);
    });
});
