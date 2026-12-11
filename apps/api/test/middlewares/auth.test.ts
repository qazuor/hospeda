/**
 * Auth Middleware Tests
 * Tests the Better Auth session resolution middleware
 */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../src/types';

// Mock Better Auth getAuth (web) and getAdminAuth (admin, HOS-2766)
const mockGetSession = vi.fn();
const mockAdminGetSession = vi.fn();
vi.mock('../../src/lib/auth', () => ({
    getAuth: () => ({
        api: {
            getSession: mockGetSession
        }
    })
}));
vi.mock('../../src/lib/auth-admin', () => ({
    getAdminAuth: () => ({
        api: {
            getSession: mockAdminGetSession
        }
    })
}));

// H-163: the real-mode path now verifies the resolved account is not
// soft-deleted before trusting the session, so these tests need a database that
// answers. `deletedAt: null` makes the assumption they always carried — "this
// account is live" — explicit. The refusal path has its own file
// (`auth.deleted-user.test.ts`).
const { deletedAtLimitMock } = vi.hoisted(() => {
    const limit = vi.fn().mockResolvedValue([{ deletedAt: null }]);
    return { deletedAtLimitMock: limit };
});

vi.mock('@repo/db', () => ({
    getDb: () => ({
        select: () => ({
            from: () => ({ where: () => ({ limit: deletedAtLimitMock }) })
        })
    }),
    users: { id: 'users.id', deletedAt: 'users.deletedAt' },
    eq: (column: unknown, value: unknown) => ({ column, value })
}));

// Mock the validated env object used by auth middleware.
// vi.resetModules() in tests below re-imports auth.ts, which reads env at module level.
// This mock must survive resets, so we use a mutable reference.
const mockEnvValues: Record<string, unknown> = {
    NODE_ENV: 'test',
    HOSPEDA_DISABLE_AUTH: true,
    HOSPEDA_ALLOW_MOCK_ACTOR: true
};

vi.mock('../../src/utils/env', () => ({
    env: new Proxy(
        {},
        {
            get: (_target, prop: string) => mockEnvValues[prop]
        }
    ),
    validateApiEnv: vi.fn()
}));

describe('Auth Middleware', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Reset to mock-auth-enabled defaults
        mockEnvValues.NODE_ENV = 'test';
        mockEnvValues.HOSPEDA_DISABLE_AUTH = true;
        mockEnvValues.HOSPEDA_ALLOW_MOCK_ACTOR = true;
    });

    afterEach(() => {
        vi.resetModules();
    });

    describe('authMiddleware (mock mode)', () => {
        it('should return a middleware handler', async () => {
            const { authMiddleware } = await import('../../src/middlewares/auth');

            const result = authMiddleware();

            expect(typeof result).toBe('function');
        });

        it('should set user and session on context with valid token', async () => {
            const { authMiddleware } = await import('../../src/middlewares/auth');

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                const session = c.get('session');
                return c.json({ hasUser: !!user, hasSession: !!session, userId: user?.id });
            });

            const res = await app.request('/test', {
                headers: { Authorization: 'Bearer valid-test-token-here' }
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.hasUser).toBe(true);
            expect(body.hasSession).toBe(true);
            expect(body.userId).toBe('00000000-0000-4000-8000-000000000099');
        });

        it('should not set user or session without authorization header', async () => {
            const { authMiddleware } = await import('../../src/middlewares/auth');

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                const session = c.get('session');
                return c.json({ hasUser: !!user, hasSession: !!session });
            });

            const res = await app.request('/test');

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.hasUser).toBe(false);
            expect(body.hasSession).toBe(false);
        });

        it('should not set user or session with invalid token', async () => {
            const { authMiddleware } = await import('../../src/middlewares/auth');

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                return c.json({ hasUser: !!user });
            });

            const res = await app.request('/test', {
                headers: { Authorization: 'Bearer invalid_token_here' }
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.hasUser).toBe(false);
        });

        it('should not set user or session with expired token', async () => {
            const { authMiddleware } = await import('../../src/middlewares/auth');

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                return c.json({ hasUser: !!user });
            });

            const res = await app.request('/test', {
                headers: {
                    Authorization:
                        'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjE1MTYyMzkwMjJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
                }
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.hasUser).toBe(false);
        });

        it('should be callable multiple times', async () => {
            const { authMiddleware } = await import('../../src/middlewares/auth');

            const result1 = authMiddleware();
            const result2 = authMiddleware();

            expect(typeof result1).toBe('function');
            expect(typeof result2).toBe('function');
        });
    });

    describe('authMiddleware (real mode)', () => {
        beforeEach(() => {
            mockEnvValues.HOSPEDA_DISABLE_AUTH = false;
        });

        it('should call getSession with request headers', async () => {
            vi.resetModules();
            const { authMiddleware } = await import('../../src/middlewares/auth');

            mockGetSession.mockResolvedValue({
                session: {
                    id: 'session-1',
                    userId: 'user-uuid',
                    expiresAt: new Date(),
                    token: 'token',
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    ipAddress: null,
                    userAgent: null
                },
                user: {
                    id: 'user-uuid',
                    name: 'Test',
                    email: 'test@example.com',
                    emailVerified: true,
                    image: null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    role: 'USER',
                    banned: false,
                    banReason: null,
                    banExpires: null
                }
            });

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                return c.json({ userId: user?.id });
            });

            const res = await app.request('/test');

            expect(res.status).toBe(200);
            expect(mockGetSession).toHaveBeenCalledWith({
                headers: expect.any(Headers)
            });
            const body = await res.json();
            expect(body.userId).toBe('user-uuid');
        });

        it('should pass through without error when no session exists', async () => {
            vi.resetModules();
            const { authMiddleware } = await import('../../src/middlewares/auth');

            mockGetSession.mockResolvedValue(null);

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                return c.json({ hasUser: !!user });
            });

            const res = await app.request('/test');

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.hasUser).toBe(false);
        });

        it('should handle session resolution errors gracefully', async () => {
            vi.resetModules();
            const { authMiddleware } = await import('../../src/middlewares/auth');

            mockGetSession.mockRejectedValue(new Error('Session error'));

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('/test', (c) => {
                const user = c.get('user');
                return c.json({ hasUser: !!user });
            });

            const res = await app.request('/test');

            // Should not throw, should pass through as unauthenticated
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.hasUser).toBe(false);
        });
    });

    describe('authMiddleware surface selection (HOS-2766 AC-1, AC-3, AC-6)', () => {
        const sessionOf = (surface: 'web' | 'admin', userId: string) => ({
            session: {
                id: `session-${surface}`,
                userId,
                expiresAt: new Date(),
                token: `token-${surface}`,
                createdAt: new Date(),
                updatedAt: new Date(),
                ipAddress: null,
                userAgent: null,
                surface
            },
            user: {
                id: userId,
                name: 'Test',
                email: `${userId}@example.com`,
                emailVerified: true,
                image: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                banned: false,
                banReason: null,
                banExpires: null
            }
        });

        const buildApp = async () => {
            vi.resetModules();
            const { authMiddleware } = await import('../../src/middlewares/auth');
            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('*', (c) =>
                c.json({ userId: c.get('user')?.id ?? null, authSurface: c.get('authSurface') })
            );
            return app;
        };

        beforeEach(() => {
            mockEnvValues.HOSPEDA_DISABLE_AUTH = false;
            mockGetSession.mockResolvedValue(sessionOf('web', 'web-user'));
            mockAdminGetSession.mockResolvedValue(sessionOf('admin', 'admin-user'));
        });

        it('reads the web session on a public route without the header', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/public/auth/me');

            // Assert
            expect(await res.json()).toEqual({ userId: 'web-user', authSurface: 'web' });
            expect(mockAdminGetSession).not.toHaveBeenCalled();
        });

        it('reads the admin session when the admin app sends the header', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/public/auth/me', {
                headers: { 'x-hospeda-surface': 'admin' }
            });

            // Assert
            expect(await res.json()).toEqual({ userId: 'admin-user', authSurface: 'admin' });
            expect(mockGetSession).not.toHaveBeenCalled();
        });

        it('an admin route with only a web session is a guest, even with header web', async () => {
            // Arrange: the browser holds a web session; the admin instance sees none.
            mockAdminGetSession.mockResolvedValue(null);
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/admin/users', {
                headers: { 'x-hospeda-surface': 'web' }
            });

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'admin' });
            expect(mockGetSession).not.toHaveBeenCalled();
        });

        it('the header admin on a protected route without an admin session is a guest, never the web session', async () => {
            // Arrange
            mockAdminGetSession.mockResolvedValue(null);
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/protected/users/me', {
                headers: { 'x-hospeda-surface': 'admin' }
            });

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'admin' });
            expect(mockGetSession).not.toHaveBeenCalled();
        });

        it('a session whose surface is not the resolved one continues as a guest', async () => {
            // Arrange: shared-secret misconfiguration, the admin instance resolves a web row.
            mockAdminGetSession.mockResolvedValue(sessionOf('web', 'web-user'));
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/admin/users');

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'admin' });
        });

        it('an admin session reaching the web instance continues as a guest too', async () => {
            // Arrange
            mockGetSession.mockResolvedValue(sessionOf('admin', 'admin-user'));
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/public/auth/me');

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'web' });
        });
    });

    describe('authMiddleware admin origin rule (HOS-2766 I-2)', () => {
        const ADMIN_ORIGIN = 'https://admin.hospeda.com.ar';
        const WEB_ORIGIN = 'https://hospeda.com.ar';

        const sessionOf = (surface: 'web' | 'admin', userId: string) => ({
            session: {
                id: `session-${surface}`,
                userId,
                expiresAt: new Date(),
                token: `token-${surface}`,
                createdAt: new Date(),
                updatedAt: new Date(),
                ipAddress: null,
                userAgent: null,
                surface
            },
            user: {
                id: userId,
                name: 'Test',
                email: `${userId}@example.com`,
                emailVerified: true,
                image: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                banned: false,
                banReason: null,
                banExpires: null
            }
        });

        const buildApp = async () => {
            vi.resetModules();
            const { authMiddleware } = await import('../../src/middlewares/auth');
            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.get('*', (c) =>
                c.json({ userId: c.get('user')?.id ?? null, authSurface: c.get('authSurface') })
            );
            return app;
        };

        beforeEach(() => {
            mockEnvValues.HOSPEDA_DISABLE_AUTH = false;
            mockEnvValues.HOSPEDA_ADMIN_URL = `${ADMIN_ORIGIN}/`;
            mockGetSession.mockResolvedValue(sessionOf('web', 'web-user'));
            mockAdminGetSession.mockResolvedValue(sessionOf('admin', 'admin-user'));
        });

        it('an admin route called from the web origin is a guest and never reads the session', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/admin/users', {
                headers: { origin: WEB_ORIGIN }
            });

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'admin' });
            expect(mockAdminGetSession).not.toHaveBeenCalled();
        });

        it('the admin surface header from the web origin is a guest too', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/public/auth/me', {
                headers: { origin: WEB_ORIGIN, 'x-hospeda-surface': 'admin' }
            });

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'admin' });
            expect(mockAdminGetSession).not.toHaveBeenCalled();
        });

        it('a null Origin is foreign', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/admin/users', { headers: { origin: 'null' } });

            // Assert
            expect(await res.json()).toEqual({ userId: null, authSurface: 'admin' });
        });

        it('an admin route called from the admin origin uses the admin session', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/admin/users', {
                headers: { origin: ADMIN_ORIGIN }
            });

            // Assert
            expect(await res.json()).toEqual({ userId: 'admin-user', authSurface: 'admin' });
        });

        it('an admin route called with no Origin (SSR, server to server) uses the admin session', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const res = await app.request('/api/v1/admin/users');

            // Assert
            expect(await res.json()).toEqual({ userId: 'admin-user', authSurface: 'admin' });
        });

        it('web routes are unaffected by the Origin header', async () => {
            // Arrange
            const app = await buildApp();

            // Act
            const fromWeb = await app.request('/api/v1/public/auth/me', {
                headers: { origin: WEB_ORIGIN }
            });
            const fromAdmin = await app.request('/api/v1/public/auth/me', {
                headers: { origin: ADMIN_ORIGIN }
            });

            // Assert
            expect(await fromWeb.json()).toEqual({ userId: 'web-user', authSurface: 'web' });
            expect(await fromAdmin.json()).toEqual({ userId: 'web-user', authSurface: 'web' });
        });
    });

    describe('requireAuth', () => {
        it('should throw 401 when no user in context', async () => {
            const { authMiddleware, requireAuth } = await import('../../src/middlewares/auth');

            const app = new Hono<AppBindings>();
            app.onError((err, c) => {
                if ('status' in err) {
                    return c.json({ error: err.message }, err.status as 401);
                }
                return c.json({ error: 'Internal error' }, 500);
            });
            app.use(authMiddleware());
            app.use(requireAuth);
            app.get('/test', (c) => c.json({ message: 'success' }));

            // No auth header = no user
            const res = await app.request('/test');

            expect(res.status).toBe(401);
        });

        it('should pass through when user exists in context', async () => {
            const { authMiddleware, requireAuth } = await import('../../src/middlewares/auth');

            const app = new Hono<AppBindings>();
            app.use(authMiddleware());
            app.use(requireAuth);
            app.get('/test', (c) => c.json({ message: 'success' }));

            const res = await app.request('/test', {
                headers: { Authorization: 'Bearer valid-test-token' }
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.message).toBe('success');
        });
    });
});
