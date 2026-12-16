/**
 * Tests for GET /api/v1/protected/referrals/referee-discount (HOS-3104).
 *
 * Mounted with the actor injected, like `protected-me.test.ts`, so the real
 * `ServiceError` turns a guest into a 401. Only `readMyRefereeDiscount` is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockReadMyRefereeDiscount } = vi.hoisted(() => ({
    mockReadMyRefereeDiscount: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    readMyRefereeDiscount: mockReadMyRefereeDiscount
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { MyRefereeDiscountResponseSchema, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { protectedReferralRoutes } from '../../../src/routes/referral';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';
import { injectClock } from '../../../src/utils/clock';

const NOW = new Date('2026-12-16T12:00:00.000Z');
injectClock({ clock: { now: () => NOW } });

const USER_ID = '11111111-1111-4111-8111-111111111111';

function buildApp(actor: unknown): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', actor as never);
        return next();
    });
    app.route('/api/v1/protected/referrals', protectedReferralRoutes);
    return app;
}

describe('GET /api/v1/protected/referrals/referee-discount', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('answers 401 for a guest (a real UUID) and reads nothing', async () => {
        // Act
        const res = await buildApp(createGuestActor()).request(
            '/api/v1/protected/referrals/referee-discount'
        );

        // Assert
        expect(res.status).toBe(401);
        expect(mockReadMyRefereeDiscount).not.toHaveBeenCalled();
    });

    it("answers the user's eligibility and offer, private and never cached", async () => {
        // Arrange
        const payload = {
            eligible: true,
            offer: {
                discountKind: 'PERCENTAGE',
                value: 50,
                durationKind: 'FIRST_CHARGE',
                durationCharges: null
            }
        } as const;
        mockReadMyRefereeDiscount.mockResolvedValue(payload);

        // Act
        const res = await buildApp({
            id: USER_ID,
            roles: [RoleEnum.USER],
            permissions: []
        }).request('/api/v1/protected/referrals/referee-discount');

        // Assert
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        const body = (await res.json()) as { data: unknown };
        expect(MyRefereeDiscountResponseSchema.parse(body.data)).toEqual(payload);
        expect(mockReadMyRefereeDiscount).toHaveBeenCalledWith({ userId: USER_ID, now: NOW });
    });
});
