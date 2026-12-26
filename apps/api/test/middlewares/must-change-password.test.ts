/**
 * Tests for mustChangePasswordGate middleware (SPEC-239 T-041)
 *
 * Verifies:
 * 1. Gate blocks a protected route when the mock flag is set → 403 PASSWORD_CHANGE_REQUIRED
 * 2. Gate ALLOWS the change-password endpoint even when the flag is set
 * 3. Gate allows a normal protected route when the flag is absent
 * 4. Gate covers every admin route too (HOS-4427), and it is mounted before the first
 *
 * These tests use the mock-actor infrastructure (`HOSPEDA_ALLOW_MOCK_ACTOR=true`
 * in .env.test) and the `x-mock-must-change-password` test header introduced in
 * mustChangePasswordGate.  All three required mock headers are sent so the actor
 * middleware resolves a real actor (and does not hit the guest fallback).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app.js';
import { mustChangePasswordGate } from '../../src/middlewares/must-change-password.js';
import type { AppBindings, AppOpenAPI } from '../../src/types.js';

/** A protected route that requires auth and carries no special gates */
const PROTECTED_ROUTE = '/api/v1/protected/auth/change-password';

/** Profile status endpoint — lightweight protected route, no billing gate */
const PROTECTED_ME = '/api/v1/protected/profile/status';

/** An admin route, covered by the same gate */
const ADMIN_ROUTE = '/api/v1/admin/users';

const MOCK_ACTOR_ID = '11111111-1111-4111-a111-111111111111';
const MOCK_ACTOR_ROLE = 'USER';
const MOCK_ACTOR_PERMISSIONS_EMPTY = JSON.stringify([]);
const MOCK_ACTOR_PERMISSIONS_ADMIN = JSON.stringify([
    PermissionEnum.ACCESS_API_PUBLIC,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.USER_READ_ALL
]);

/** Common headers for an authenticated mock actor */
function authHeaders(permissions: string = MOCK_ACTOR_PERMISSIONS_EMPTY): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        // HOSPEDA_DISABLE_AUTH=true means any 'Bearer *' is a valid token
        authorization: 'Bearer test-token',
        'x-mock-actor-id': MOCK_ACTOR_ID,
        'x-mock-actor-role': MOCK_ACTOR_ROLE,
        'x-mock-actor-permissions': permissions
    };
}

describe('mustChangePasswordGate middleware (SPEC-239 T-041)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    // -------------------------------------------------------------------------
    // Gate blocks protected routes when flag is set
    // -------------------------------------------------------------------------

    describe('when x-mock-must-change-password: true', () => {
        it('blocks a generic protected route with 403 PASSWORD_CHANGE_REQUIRED', async () => {
            // Arrange
            const headers: Record<string, string> = {
                ...authHeaders(),
                'x-mock-must-change-password': 'true'
            };

            // Act — using a lightweight protected endpoint that exists
            const res = await app.request(PROTECTED_ME, {
                method: 'GET',
                headers
            });

            // Assert — gate must fire before the route handler
            expect(res.status).toBe(403);
            const body = (await res.json()) as { error?: { code?: string } };
            expect(body.error?.code).toBe('PASSWORD_CHANGE_REQUIRED');
        });

        it('allows the change-password endpoint (exempt path)', async () => {
            // Arrange — flag is set BUT endpoint is on the exempt list
            const headers: Record<string, string> = {
                ...authHeaders(),
                'x-mock-must-change-password': 'true',
                'content-type': 'application/json'
            };

            // Act — POST to the change-password endpoint; it will fail auth or
            // validation (no real body / credentials) but it must NOT fail with
            // 403 PASSWORD_CHANGE_REQUIRED from the gate.
            const res = await app.request(PROTECTED_ROUTE, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    currentPassword: 'OldPass123!',
                    newPassword: 'NewPass123!'
                })
            });

            // Assert — gate did NOT block; downstream handler may return 400/500
            // but never PASSWORD_CHANGE_REQUIRED from our gate.
            expect(res.status).not.toBe(404);
            const body = (await res.json()) as { error?: { code?: string } };
            expect(body.error?.code).not.toBe('PASSWORD_CHANGE_REQUIRED');
        });
    });

    // -------------------------------------------------------------------------
    // Gate is transparent when flag is absent
    // -------------------------------------------------------------------------

    describe('when x-mock-must-change-password header is absent', () => {
        it('passes through to the handler (does not block)', async () => {
            // Arrange — no must-change-password header
            const headers = authHeaders();

            // Act
            const res = await app.request(PROTECTED_ME, {
                method: 'GET',
                headers
            });

            // Assert — gate did not fire; result is whatever the handler returns
            expect(res.status).not.toBe(404);
            const body = (await res.json()) as { error?: { code?: string } };
            expect(body.error?.code).not.toBe('PASSWORD_CHANGE_REQUIRED');
        });
    });

    // -------------------------------------------------------------------------
    // Admin routes are covered too (HOS-4427, AC-F5-10.4)
    // -------------------------------------------------------------------------

    describe('admin routes', () => {
        const adminHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
            ...authHeaders(MOCK_ACTOR_PERMISSIONS_ADMIN),
            'x-mock-actor-role': 'SUPER_ADMIN',
            ...extra
        });

        it.each([
            ['GET', '/api/v1/admin/metrics'],
            ['GET', ADMIN_ROUTE],
            ['DELETE', `${ADMIN_ROUTE}/${MOCK_ACTOR_ID}`],
            // A path that merely ends like the exempt endpoint is not exempt.
            ['POST', '/api/v1/admin/auth/change-password']
        ])('blocks %s %s with 403 PASSWORD_CHANGE_REQUIRED', async (method, path) => {
            const res = await app.request(path, {
                method,
                headers: adminHeaders({ 'x-mock-must-change-password': 'true' })
            });

            expect(res.status).toBe(403);
            const body = (await res.json()) as { error?: { code?: string } };
            expect(body.error?.code).toBe('PASSWORD_CHANGE_REQUIRED');
        });

        it('lets the same account through once the flag is gone', async () => {
            const res = await app.request(ADMIN_ROUTE, { method: 'GET', headers: adminHeaders() });

            expect(res.status).toBe(200);
        });

        it.each([
            ['GET', '/api/v1/public/auth/me'],
            ['POST', '/api/v1/public/auth/signout']
        ])('keeps %s %s reachable, so the person can recover', async (method, path) => {
            const res = await app.request(path, {
                method,
                headers: adminHeaders({ 'x-mock-must-change-password': 'true' })
            });

            expect(res.status).toBe(200);
            expect(await res.text()).not.toContain('PASSWORD_CHANGE_REQUIRED');
        });
    });
});

describe('mustChangePasswordGate with a real session user', () => {
    const buildApp = (user: Record<string, unknown> | null): Hono<AppBindings> => {
        const app = new Hono<AppBindings>();
        app.use('*', async (c, next) => {
            c.set('user', user as never);
            await next();
        });
        app.use('/api/v1/admin/*', mustChangePasswordGate());
        app.get('/api/v1/admin/users', (c) => c.json({ ok: true }));
        return app;
    };

    it.each([
        ['flag on', { id: MOCK_ACTOR_ID, mustChangePassword: true }, 403],
        ['flag off', { id: MOCK_ACTOR_ID, mustChangePassword: false }, 200],
        // A guest goes on to the 401 of the route's own auth check.
        ['no session', null, 200]
    ])('%s', async (_label, user, status) => {
        const res = await buildApp(user).request('/api/v1/admin/users');

        expect(res.status).toBe(status);
    });

    it.each([
        ['the change-password route itself', PROTECTED_ROUTE, 200],
        ['a route hanging from it', `${PROTECTED_ROUTE}/history`, 403],
        ['a route that only starts the same', `${PROTECTED_ROUTE}-policy`, 403]
    ])('exempts the exact path only: %s', async (_label, path, status) => {
        const app = new Hono<AppBindings>();
        app.use('*', async (c, next) => {
            c.set('user', { id: MOCK_ACTOR_ID, mustChangePassword: true } as never);
            await next();
        });
        app.use('/api/v1/protected/*', mustChangePasswordGate());
        app.all('*', (c) => c.json({ ok: true }));

        const res = await app.request(path);

        expect(res.status).toBe(status);
    });
});

describe('mount of the gate on the admin tier (guard)', () => {
    const source = readFileSync(resolve(__dirname, '../../src/routes/index.ts'), 'utf8');
    const MOUNT = /^( *)app\.use\('\/api\/v1\/admin\/\*', mustChangePasswordGate\(\)\);$/m;

    it('is mounted before the first admin route', () => {
        const mount = source.match(MOUNT);
        const firstRoute = source.search(/app\.route\(\s*'\/api\/v1\/admin/);

        expect(mount?.index).toBeGreaterThan(-1);
        expect(firstRoute).toBeGreaterThan(-1);
        expect(mount?.index ?? Number.POSITIVE_INFINITY).toBeLessThan(firstRoute);
    });

    it('is unconditional: top level of setupRoutes, not inside the rate-limit switch', () => {
        expect(source.match(MOUNT)?.[1]).toHaveLength(4);
    });
});
