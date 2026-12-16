/**
 * Tests for GET /api/v1/public/referrals/r/:code (HOS-3056, AC-4).
 *
 * A valid code sets `hospeda_ref` with the DB lifetime and redirects to the
 * localized signup; an invalid code (or a failing resolution) redirects to the
 * same place without a cookie. Every answer is `no-store`.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            NODE_ENV: 'production',
            HOSPEDA_DEPLOY_ENV: 'prod',
            HOSPEDA_TESTING_RATE_LIMIT: false,
            HOSPEDA_DEV_COOKIE_DOMAIN: undefined,
            HOSPEDA_SITE_URL: 'https://hospeda.com.ar/'
        }
    };
});

vi.mock('../../../src/middlewares/rate-limit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/middlewares/rate-limit')>()),
    createPerRouteRateLimitMiddleware: () => async (_c: unknown, next: () => Promise<void>) => {
        await next();
    }
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { mockResolveReferralLink } = vi.hoisted(() => ({ mockResolveReferralLink: vi.fn() }));

vi.mock('@repo/service-core', () => ({ resolveReferralLink: mockResolveReferralLink }));

import { publicReferralRoutes } from '../../../src/routes/referral';
import { env } from '../../../src/utils/env';

function buildApp(): Hono {
    const app = new Hono({ strict: false });
    app.route('/api/v1/public/referrals', publicReferralRoutes);
    return app;
}

describe('GET /api/v1/public/referrals/r/:code', () => {
    let app: Hono;

    beforeEach(() => {
        vi.clearAllMocks();
        app = buildApp();
    });

    it('sets hospeda_ref with the DB Max-Age and redirects to the signup page', async () => {
        mockResolveReferralLink.mockResolvedValue({
            status: 'VALID',
            code: 'AB3K9X2Q',
            cookieDays: 30
        });

        const res = await app.request('/api/v1/public/referrals/r/ab3k9x2q', {
            headers: { 'accept-language': 'es-AR,es;q=0.9' }
        });

        expect(res.status).toBe(302);
        // HOS-3104: a valid link flags the signup page so it shows the referee discount.
        expect(res.headers.get('location')).toBe(
            'https://hospeda.com.ar/es/auth/signup/?referral=1'
        );
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(mockResolveReferralLink).toHaveBeenCalledWith({ code: 'ab3k9x2q' });

        const cookie = res.headers.get('set-cookie') ?? '';
        expect(cookie).toMatch(/^hospeda_ref=AB3K9X2Q;/);
        expect(cookie).toContain('Max-Age=2592000');
        expect(cookie).toContain('Domain=hospeda.com.ar');
        expect(cookie).toContain('Path=/');
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Lax');
    });

    it('on staging writes the staging-scoped name on the same domain (HOS-955 lesson)', async () => {
        const mutableEnv = env as { HOSPEDA_DEPLOY_ENV?: string };
        const previous = mutableEnv.HOSPEDA_DEPLOY_ENV;
        mutableEnv.HOSPEDA_DEPLOY_ENV = 'preview';
        try {
            mockResolveReferralLink.mockResolvedValue({
                status: 'VALID',
                code: 'AB3K9X2Q',
                cookieDays: 30
            });

            const res = await app.request('/api/v1/public/referrals/r/AB3K9X2Q');

            const cookie = res.headers.get('set-cookie') ?? '';
            expect(cookie).toMatch(/^hospeda-staging_ref=AB3K9X2Q;/);
            expect(cookie).toContain('Domain=hospeda.com.ar');
        } finally {
            mutableEnv.HOSPEDA_DEPLOY_ENV = previous;
        }
    });

    it('follows the cookie lifetime the program row holds', async () => {
        mockResolveReferralLink.mockResolvedValue({
            status: 'VALID',
            code: 'AB3K9X2Q',
            cookieDays: 7
        });

        const res = await app.request('/api/v1/public/referrals/r/AB3K9X2Q');

        expect(res.headers.get('set-cookie')).toContain('Max-Age=604800');
    });

    it('redirects without a cookie for an invalid code', async () => {
        mockResolveReferralLink.mockResolvedValue({ status: 'INVALID' });

        const res = await app.request('/api/v1/public/referrals/r/NOPE', {
            headers: { 'accept-language': 'es' }
        });

        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toBe('https://hospeda.com.ar/es/auth/signup/');
        expect(res.headers.get('set-cookie')).toBeNull();
        expect(res.headers.get('cache-control')).toBe('no-store');
    });

    it('redirects without a cookie when resolution throws', async () => {
        mockResolveReferralLink.mockRejectedValue(new Error('db down'));

        const res = await app.request('/api/v1/public/referrals/r/AB3K9X2Q');

        expect(res.status).toBe(302);
        expect(res.headers.get('set-cookie')).toBeNull();
    });

    it('localizes the signup target from Accept-Language', async () => {
        mockResolveReferralLink.mockResolvedValue({ status: 'INVALID' });

        const res = await app.request('/api/v1/public/referrals/r/AB3K9X2Q', {
            headers: { 'accept-language': 'pt-BR,pt;q=0.9' }
        });

        expect(res.headers.get('location')).toBe('https://hospeda.com.ar/pt/auth/signup/');
    });

    it('defaults the signup target to Spanish', async () => {
        mockResolveReferralLink.mockResolvedValue({ status: 'INVALID' });

        const res = await app.request('/api/v1/public/referrals/r/AB3K9X2Q');

        expect(res.headers.get('location')).toBe('https://hospeda.com.ar/es/auth/signup/');
    });
});
