/**
 * Unit tests for the public one-click unsubscribe route of the venue notices
 * (HOS-2267 6.5, HOS-2617 pattern). The DB write is mocked at the module boundary; tokens are real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const SITE = 'http://localhost:4321';
const ID = '3f1c7a52-9d0e-4b6a-8c11-5a2e7b9d4f01';

const mockApply = vi.fn();

vi.mock('../../../src/utils/venue-notifications/unsubscribe', () => ({
    applyVenueNotificationUnsubscribe: (input: unknown) => mockApply(input)
}));

vi.mock('../../../src/middlewares/rate-limit', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../../src/middlewares/rate-limit')>();
    return {
        ...original,
        createPerRouteRateLimitMiddleware: () => async (_c: unknown, next: () => Promise<void>) => {
            await next();
        }
    };
});

import { Hono } from 'hono';
import { publicVenueNotificationRoutes } from '../../../src/routes/venue-notification/public-unsubscribe';
import { createVenueNotificationToken } from '../../../src/utils/venue-notifications/unsubscribe-token';

const buildApp = () => {
    const app = new Hono();
    app.route('/api/v1/public/venue-notifications', publicVenueNotificationRoutes);
    return app;
};

const call = (query: string) =>
    buildApp().request(`/api/v1/public/venue-notifications/unsubscribe?${query}`);

const post = (body: unknown, raw = false) =>
    buildApp().request('/api/v1/public/venue-notifications/unsubscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: raw ? (body as string) : JSON.stringify(body)
    });

beforeEach(() => {
    mockApply.mockReset();
    mockApply.mockResolvedValue('unsubscribed');
});

describe('GET /api/v1/public/venue-notifications/unsubscribe', () => {
    it.each([
        'venue_event',
        'venue_follow'
    ] as const)('writes NOTHING and redirects to the confirmation page for a valid %s token', async (kind) => {
        const token = createVenueNotificationToken({ id: ID, kind });

        const res = await call(`token=${token}&locale=en`);

        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toBe(
            `${SITE}/en/avisos/baja/?token=${encodeURIComponent(token)}`
        );
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('writes nothing for a tampered token either, the page validates on click', async () => {
        const res = await call('token=abc.AAAA&locale=pt');

        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toBe(`${SITE}/pt/avisos/baja/?token=abc.AAAA`);
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('redirects without a token query when the token is missing', async () => {
        const res = await call('locale=es');

        expect(res.headers.get('location')).toBe(`${SITE}/es/avisos/baja/`);
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('falls back to es for an unsupported locale', async () => {
        const res = await call('token=abc.def&locale=../../evil');

        expect(res.headers.get('location')).toBe(`${SITE}/es/avisos/baja/?token=abc.def`);
    });
});

describe('POST /api/v1/public/venue-notifications/unsubscribe', () => {
    it.each([
        'venue_event',
        'venue_follow'
    ] as const)('closes the row for a valid %s token', async (kind) => {
        const token = createVenueNotificationToken({ id: ID, kind });

        const res = await post({ token });
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.data.status).toBe('unsubscribed');
        expect(mockApply).toHaveBeenCalledTimes(1);
        expect(mockApply).toHaveBeenCalledWith({ id: ID, kind });
    });

    it('is idempotent: an already closed row answers 200 as well', async () => {
        mockApply.mockResolvedValue('already_unsubscribed');
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_event' });

        const first = await post({ token });
        const second = await post({ token });

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect((await second.json()).data.status).toBe('already_unsubscribed');
    });

    it('changes nothing and answers 401 for a tampered token', async () => {
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_event' });
        const [payload] = token.split('.');

        const res = await post({ token: `${payload}.AAAA` });

        expect(res.status).toBe(401);
        expect((await res.json()).error.reason).toBe('VENUE_NOTICE_TOKEN_INVALID');
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('changes nothing for a token signed with a foreign secret', async () => {
        const token = createVenueNotificationToken({
            id: ID,
            kind: 'venue_follow',
            secret: 'another-secret-another-secret-another-1'
        });

        const res = await post({ token });

        expect(res.status).toBe(401);
        expect(mockApply).not.toHaveBeenCalled();
    });

    it.each([
        ['an empty body', '{}'],
        ['an unreadable body', 'not json'],
        ['a non-string token', '{"token":42}']
    ])('answers 400 for %s', async (_label, raw) => {
        const res = await post(raw, true);

        expect(res.status).toBe(400);
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('does not claim success when the write fails', async () => {
        mockApply.mockRejectedValue(new Error('db down'));
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_follow' });

        const res = await post({ token });

        expect(res.status).toBe(500);
    });
});
