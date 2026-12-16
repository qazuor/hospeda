/**
 * Tests for GET /api/v1/public/referrals/referee-offer (HOS-3104).
 *
 * The offer comes from the code the program points at; no session is read and
 * the answer is never cached (an admin repointing the program shows at once).
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/middlewares/rate-limit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/middlewares/rate-limit')>()),
    createPerRouteRateLimitMiddleware: () => async (_c: unknown, next: () => Promise<void>) => {
        await next();
    }
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { mockReadRefereeProgramCode } = vi.hoisted(() => ({
    mockReadRefereeProgramCode: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    readRefereeProgramCode: mockReadRefereeProgramCode
}));

import { PublicRefereeOfferResponseSchema } from '@repo/schemas';
import { publicReferralRoutes } from '../../../src/routes/referral';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';
import { injectClock } from '../../../src/utils/clock';

const NOW = new Date('2026-12-16T12:00:00.000Z');
injectClock({ clock: { now: () => NOW } });

function buildApp(): Hono<AppBindings> {
    const app = new Hono<AppBindings>({ strict: false });
    // Public routes run behind the actor middleware; a visitor is the guest actor.
    app.use((c, next) => {
        c.set('actor', createGuestActor());
        return next();
    });
    app.route('/api/v1/public/referrals', publicReferralRoutes);
    return app;
}

const offer = {
    discountKind: 'PERCENTAGE',
    value: 50,
    durationKind: 'FIRST_CHARGE',
    durationCharges: null
} as const;

describe('GET /api/v1/public/referrals/referee-offer', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('answers the offer of the code the program points at, never cached', async () => {
        // Arrange
        mockReadRefereeProgramCode.mockResolvedValue({ promo: { id: 'x' }, offer });

        // Act
        const res = await buildApp().request('/api/v1/public/referrals/referee-offer');

        // Assert
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const body = (await res.json()) as { data: unknown };
        expect(PublicRefereeOfferResponseSchema.parse(body.data)).toEqual({ offer });
        expect(mockReadRefereeProgramCode).toHaveBeenCalledWith({ now: NOW });
    });

    it('answers a null offer when the program offers none', async () => {
        // Arrange
        mockReadRefereeProgramCode.mockResolvedValue(null);

        // Act
        const res = await buildApp().request('/api/v1/public/referrals/referee-offer');

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: unknown };
        expect(body.data).toEqual({ offer: null });
    });
});
