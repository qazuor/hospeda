/**
 * Tests for POST /api/v1/protected/referrals/me/seen (HOS-3144).
 *
 * Same harness as `protected-me.test.ts`: one mounted router with the actor
 * injected and the REAL `ServiceError` (the global `@repo/service-core` fake
 * would turn the 401 into a 500). Only `markReferralsSeen` is stubbed; the rest
 * of the module is the real one, so a new import cannot silently be undefined.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockMarkReferralsSeen } = vi.hoisted(() => ({ mockMarkReferralsSeen: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, markReferralsSeen: mockMarkReferralsSeen };
});

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { MyReferralsSeenResponseSchema, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { Hono } from 'hono';
import { protectedReferralRoutes } from '../../../src/routes/referral';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';
import { injectClock } from '../../../src/utils/clock';

const NOW = new Date('2026-12-18T12:00:00.000Z');
injectClock({ clock: { now: () => NOW } });

const USER_ID = '11111111-1111-4111-8111-111111111111';
const READ_AT = '2026-12-18T11:59:00.000Z';

/** A POST with a JSON body. */
function post(body: unknown): RequestInit {
    return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    };
}
const userActor = { id: USER_ID, roles: [RoleEnum.USER], permissions: [] };

function buildApp(actor: unknown): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', actor as never);
        return next();
    });
    app.route('/api/v1/protected/referrals', protectedReferralRoutes);
    return app;
}

describe('POST /api/v1/protected/referrals/me/seen', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('answers 401 for a guest (a real UUID) and writes nothing', async () => {
        // Arrange
        const app = buildApp(createGuestActor());

        // Act
        const res = await app.request(
            '/api/v1/protected/referrals/me/seen',
            post({ readAt: READ_AT })
        );

        // Assert
        expect(res.status).toBe(401);
        expect(mockMarkReferralsSeen).not.toHaveBeenCalled();
    });

    it('marks the actor own referrals seen up to the posted readAt, uncached', async () => {
        // Arrange
        mockMarkReferralsSeen.mockResolvedValue({ seenAt: new Date(READ_AT) });
        const app = buildApp(userActor);

        // Act
        const res = await app.request(
            '/api/v1/protected/referrals/me/seen',
            post({ readAt: READ_AT })
        );

        // Assert
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        const body = (await res.json()) as { data: unknown };
        expect(body.data).toEqual({ seenAt: READ_AT });
        expect(MyReferralsSeenResponseSchema.safeParse(body.data).success).toBe(true);
        expect(mockMarkReferralsSeen).toHaveBeenCalledTimes(1);
        expect(mockMarkReferralsSeen).toHaveBeenCalledWith({
            userId: USER_ID,
            readAt: new Date(READ_AT),
            now: NOW
        });
    });

    it.each([
        ['no body', undefined],
        ['no readAt', {}],
        ['a non-ISO readAt', { readAt: 'now' }],
        ['an extra key', { readAt: READ_AT, seenAt: READ_AT }]
    ])('answers 400 for %s and writes nothing', async (_label, body) => {
        const app = buildApp(userActor);

        const res = await app.request(
            '/api/v1/protected/referrals/me/seen',
            body === undefined ? { method: 'POST' } : post(body)
        );

        expect(res.status).toBe(400);
        expect(mockMarkReferralsSeen).not.toHaveBeenCalled();
    });

    it('answers 404 when the service finds no live user row', async () => {
        mockMarkReferralsSeen.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'User not found')
        );
        const app = buildApp(userActor);

        const res = await app.request(
            '/api/v1/protected/referrals/me/seen',
            post({ readAt: READ_AT })
        );

        expect(res.status).toBe(404);
    });

    it('does not answer GET on the seen path', async () => {
        const app = buildApp(userActor);

        const res = await app.request('/api/v1/protected/referrals/me/seen');

        expect(res.status).toBe(404);
        expect(mockMarkReferralsSeen).not.toHaveBeenCalled();
    });
});
