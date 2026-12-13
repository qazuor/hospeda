/**
 * @file admin-auth-origin-guard.test.ts
 * @description HOS-2766 I-2: the admin Better Auth router (`/api/admin-auth/*`)
 * refuses any request whose Origin is not the admin app's, so a page on the web
 * origin cannot read `get-session` or act with a staff member's admin cookie.
 */

import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockEnvValues: Record<string, unknown> = {};

vi.mock('../../src/utils/env', () => ({
    env: new Proxy({}, { get: (_target, prop: string) => mockEnvValues[prop] }),
    validateApiEnv: vi.fn()
}));

const ADMIN_ORIGIN = 'https://admin.hospeda.com.ar';
const WEB_ORIGIN = 'https://hospeda.com.ar';

const buildApp = async () => {
    const { adminAuthOriginGuard } = await import('../../src/middlewares/admin-auth-origin-guard');
    const app = new Hono();
    app.use('/api/admin-auth/*', adminAuthOriginGuard());
    app.all('/api/admin-auth/*', (c) => c.json({ reached: true }));
    return app;
};

describe('adminAuthOriginGuard', () => {
    beforeEach(() => {
        vi.resetModules();
        mockEnvValues.HOSPEDA_ADMIN_URL = `${ADMIN_ORIGIN}/`;
    });

    it('refuses get-session from the web origin with 403 and the standard error shape', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request('/api/admin-auth/get-session', {
            headers: { origin: WEB_ORIGIN, cookie: 'hospeda-admin.session_token=x' }
        });

        // Assert
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({
            success: false,
            error: { code: 'FORBIDDEN', message: expect.any(String) }
        });
    });

    it.each([
        ['POST', '/api/admin-auth/sign-out'],
        ['POST', '/api/admin-auth/sign-in/email']
    ])('refuses %s %s from the web origin', async (method, path) => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request(path, { method, headers: { origin: WEB_ORIGIN } });

        // Assert
        expect(res.status).toBe(403);
    });

    it('refuses a null Origin', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request('/api/admin-auth/get-session', {
            headers: { origin: 'null' }
        });

        // Assert
        expect(res.status).toBe(403);
    });

    it('lets the admin origin through', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request('/api/admin-auth/get-session', {
            headers: { origin: ADMIN_ORIGIN }
        });

        // Assert
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ reached: true });
    });

    it('lets a request with no Origin through (SSR, e2e request contexts)', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request('/api/admin-auth/get-session');

        // Assert
        expect(res.status).toBe(200);
    });

    it('does not refuse a CORS preflight, which carries no cookie and is answered by the CORS layer', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request('/api/admin-auth/get-session', {
            method: 'OPTIONS',
            headers: { origin: WEB_ORIGIN }
        });

        // Assert
        expect(res.status).not.toBe(403);
    });
});
