/**
 * Unit tests for the public «Avisame para la próxima fecha» route (HOS-2267 OQ-6, HOS-2617
 * pattern). The DB write is mocked at the module boundary; tokens are real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const SITE = 'http://localhost:4321';
const ID = '3f1c7a52-9d0e-4b6a-8c11-5a2e7b9d4f01';

const mockApply = vi.fn();

vi.mock('../../../src/utils/venue-notifications/rearm', () => ({
    applyVenueEventRearm: (input: unknown) => mockApply(input)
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
import { publicVenueRearmRoutes } from '../../../src/routes/venue-notification/public-rearm';
import {
    createVenueEventRearmToken,
    createVenueNotificationToken
} from '../../../src/utils/venue-notifications/unsubscribe-token';

const buildApp = () => {
    const app = new Hono();
    app.route('/api/v1/public/venue-notifications', publicVenueRearmRoutes);
    return app;
};

const farFuture = () => new Date(Date.now() + 7 * 24 * 3_600_000);
const goodToken = () => createVenueEventRearmToken({ id: ID, expiresAt: farFuture() });

const post = (body: unknown) =>
    buildApp().request('/api/v1/public/venue-notifications/rearm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

beforeEach(() => {
    mockApply.mockReset();
    mockApply.mockResolvedValue({ status: 'rearmed', remindForDate: '2027-01-01' });
});

describe('GET /api/v1/public/venue-notifications/rearm', () => {
    it('writes NOTHING and redirects to the confirmation page', async () => {
        const token = goodToken();

        const res = await buildApp().request(
            `/api/v1/public/venue-notifications/rearm?token=${token}&locale=en`
        );

        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toBe(
            `${SITE}/en/avisos/reactivar/?token=${encodeURIComponent(token)}`
        );
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('falls back to es for an unsupported locale', async () => {
        const res = await buildApp().request(
            '/api/v1/public/venue-notifications/rearm?token=a.b&locale=xx'
        );

        expect(res.headers.get('location')).toBe(`${SITE}/es/avisos/reactivar/?token=a.b`);
    });
});

describe('POST /api/v1/public/venue-notifications/rearm', () => {
    it('re-arms the subscription of a valid token', async () => {
        const res = await post({ token: goodToken() });
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.data).toEqual({ status: 'rearmed', remindForDate: '2027-01-01' });
        expect(mockApply).toHaveBeenCalledWith({ subscriptionId: ID });
    });

    it('answers 410 for an expired token and writes nothing', async () => {
        const token = createVenueEventRearmToken({
            id: ID,
            expiresAt: new Date(Date.now() - 1000)
        });

        const res = await post({ token });

        expect(res.status).toBe(410);
        expect((await res.json()).error.reason).toBe('VENUE_NOTICE_TOKEN_EXPIRED');
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('answers 401 for a tampered token and for an unsubscribe token', async () => {
        const [payload] = goodToken().split('.');
        const unsubscribeToken = createVenueNotificationToken({ id: ID, kind: 'venue_event' });

        const tampered = await post({ token: `${payload}.AAAA` });
        const wrongKind = await post({ token: unsubscribeToken });

        expect(tampered.status).toBe(401);
        expect(wrongKind.status).toBe(401);
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('answers 400 without a token', async () => {
        const res = await post({});

        expect(res.status).toBe(400);
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('answers 404 when there is no upcoming date to notify about', async () => {
        mockApply.mockResolvedValue({ status: 'unavailable' });

        const res = await post({ token: goodToken() });

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('VENUE_EVENT_REARM_UNAVAILABLE');
    });

    it('is idempotent: a second click answers 200 with already_rearmed', async () => {
        mockApply.mockResolvedValue({ status: 'already_rearmed', remindForDate: '2027-01-01' });

        const res = await post({ token: goodToken() });

        expect(res.status).toBe(200);
        expect((await res.json()).data.status).toBe('already_rearmed');
    });

    it('answers 500 when the write fails', async () => {
        mockApply.mockRejectedValue(new Error('db down'));

        const res = await post({ token: goodToken() });

        expect(res.status).toBe(500);
    });
});
