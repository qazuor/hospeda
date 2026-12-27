/**
 * @file auth-admin.test.ts
 * @description HOS-2766 T-027 (AC-3, AC-6, AC-7, AC-11): the admin panel's
 * Better Auth instance, built for real over the in-memory adapter (same
 * harness as `auth-sandbox-guard.test.ts`).
 *
 * The admin instance only signs staff in and out: no social providers, no
 * expo, no MCP, no sign-up, no reset mail; its own base path, cookie prefix,
 * secret and rate-limit store.
 */

import { randomUUID } from 'node:crypto';
import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';
import type { BetterAuthOptions } from 'better-auth';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('better-auth/adapters/drizzle', async () => {
    const { createMemoryDrizzleAdapter } = await import('../helpers/mcp-real-auth');
    return { drizzleAdapter: createMemoryDrizzleAdapter };
});
vi.mock('../../src/lib/auth-mcp-oauth-schema', () => ({ getMcpOAuthAdapterSchema: () => ({}) }));
vi.mock('../../src/lib/auth-deleted-user-guard', async () => {
    const { deletedUserGuardMock } = await import('../helpers/mcp-real-auth');
    return deletedUserGuardMock;
});
vi.mock('../../src/lib/auth-signup-baseline-role', async () => {
    const { baselineRoleMock } = await import('../helpers/mcp-real-auth');
    return baselineRoleMock;
});
vi.mock('@repo/db', async () => {
    const { createRealAuthDbMock } = await import('../helpers/mcp-real-auth');
    return createRealAuthDbMock();
});

import { resetAuth } from '../../src/lib/auth';
import {
    ADMIN_AUTH_DISABLED_PATHS,
    buildAdminAuth,
    getAdminAuth,
    resetAdminAuth
} from '../../src/lib/auth-admin';
import { getAuthForSurface } from '../../src/lib/auth-instance';
import { env, validateApiEnv } from '../../src/utils/env';
import { authMemoryStore, resetAuthMemoryStore } from '../helpers/mcp-real-auth';

const API = 'http://localhost:3001';

const request = (path: string, init: RequestInit = {}) =>
    getAdminAuth().handler(
        new Request(`${API}${ADMIN_AUTH_BASE_PATH}${path}`, {
            ...init,
            headers: {
                'content-type': 'application/json',
                origin: 'http://localhost:3000',
                ...(init.headers ?? {})
            }
        })
    );

describe('admin Better Auth instance', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    beforeEach(() => {
        resetAuthMemoryStore();
        resetAdminAuth();
    });

    afterEach(() => {
        resetAdminAuth();
    });

    it('is mounted at the admin base path with the admin secret', async () => {
        // Arrange / Act
        const auth = getAdminAuth();
        const context = await auth.$context;

        // Assert
        expect(auth.options.basePath).toBe(ADMIN_AUTH_BASE_PATH);
        expect(context.secret).toBe(env.HOSPEDA_BETTER_AUTH_ADMIN_SECRET);
        expect(context.secret).not.toBe(env.HOSPEDA_BETTER_AUTH_SECRET);
    });

    it('uses the admin cookie prefix', async () => {
        // Arrange / Act
        const context = await getAdminAuth().$context;

        // Assert: HOSPEDA_DEPLOY_ENV is unset in tests, so the non-staging prefix.
        expect(context.authCookies.sessionToken.name).toMatch(/hospeda-admin\.session_token$/);
    });

    it('has no social providers, no expo and no MCP plugins', () => {
        // Arrange / Act
        const options: BetterAuthOptions = getAdminAuth().options;
        const pluginIds = (options.plugins ?? []).map((plugin) => plugin.id);

        // Assert
        expect(options.socialProviders).toBeUndefined();
        expect(pluginIds).toEqual([
            'admin',
            'hospeda-sandbox-account-guard',
            'hospeda-session-surface-guard'
        ]);
    });

    it('trusts only the admin origin: neither the web origin nor the mobile deep link', () => {
        // Arrange / Act
        const options: BetterAuthOptions = getAdminAuth().options;

        // Assert (HOS-2766 I-2)
        expect(options.trustedOrigins).toEqual([new URL(env.HOSPEDA_ADMIN_URL).origin]);
    });

    it('disables sign-up and carries no reset or verification mail', () => {
        // Arrange / Act
        const options: BetterAuthOptions = getAdminAuth().options;

        // Assert
        expect(options.emailAndPassword?.enabled).toBe(true);
        expect(options.emailAndPassword?.disableSignUp).toBe(true);
        expect(options.emailAndPassword?.sendResetPassword).toBeUndefined();
        expect(options.emailVerification).toBeUndefined();
    });

    it('switches off every disabled path and keeps its own rate-limit store', () => {
        // Arrange / Act
        const { options } = getAdminAuth();

        // Assert
        expect(options.disabledPaths).toEqual([...ADMIN_AUTH_DISABLED_PATHS]);
        expect(options.rateLimit?.customStorage).toBeDefined();
        expect(options.rateLimit?.enabled).toBeUndefined();
    });

    it('accepts rateLimitEnabled so a test can force the limiter on', () => {
        // Arrange / Act
        const auth = buildAdminAuth({ rateLimitEnabled: true });

        // Assert
        expect(auth.options.rateLimit?.enabled).toBe(true);
    });

    it('answers 404 on a disabled endpoint (sign-up)', async () => {
        // Act
        const response = await request('/sign-up/email', {
            method: 'POST',
            body: JSON.stringify({ email: 'a@example.com', password: 'Password123!', name: 'A' })
        });

        // Assert
        expect(response.status).toBe(404);
        expect(response.headers.get('set-cookie')).toBeNull();
    });

    it('answers get-session without a session as null', async () => {
        // Act
        const response = await request('/get-session', { method: 'GET' });

        // Assert
        expect(response.status).toBe(200);
        expect(await response.json()).toBeNull();
    });

    it('is a singleton until reset, and getAuthForSurface serves it for admin', () => {
        // Arrange
        const first = getAdminAuth();

        // Act
        const again = getAdminAuth();
        const viaSurface = getAuthForSurface({ surface: 'admin' });
        resetAdminAuth();
        const rebuilt = getAdminAuth();

        // Assert
        expect(again).toBe(first);
        expect(viaSurface).toBe(first);
        expect(rebuilt).not.toBe(first);
    });
});

/** One hour in milliseconds. */
const HOUR = 60 * 60 * 1000;

const PASSWORD = `Pw-${randomUUID()}-Aa1!`;

const SURFACES = {
    admin: { basePath: ADMIN_AUTH_BASE_PATH, origin: 'http://localhost:3000' },
    web: { basePath: WEB_AUTH_BASE_PATH, origin: 'http://localhost:4321' }
} as const;

describe('session lifetime per surface (HOS-4417, AC-F5-5.3)', () => {
    const start = new Date('2026-06-01T08:00:00.000Z');

    beforeAll(() => {
        validateApiEnv();
    });

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: start });
        resetAuthMemoryStore();
        resetAdminAuth();
        resetAuth();
        const { password } = await getAdminAuth().$context;
        const now = new Date();
        authMemoryStore.user?.push({
            id: 'u-1',
            email: 'staff@example.com',
            name: 'Staff',
            emailVerified: true,
            createdAt: now,
            updatedAt: now
        });
        authMemoryStore.account?.push({
            id: 'a-1',
            userId: 'u-1',
            accountId: 'u-1',
            providerId: 'credential',
            password: await password.hash(PASSWORD),
            createdAt: now,
            updatedAt: now
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        resetAdminAuth();
        resetAuth();
    });

    const call = ({
        surface,
        path,
        init = {}
    }: {
        surface: keyof typeof SURFACES;
        path: string;
        init?: RequestInit;
    }) =>
        getAuthForSurface({ surface }).handler(
            new Request(`${API}${SURFACES[surface].basePath}${path}`, {
                ...init,
                headers: {
                    'content-type': 'application/json',
                    origin: SURFACES[surface].origin,
                    ...(init.headers ?? {})
                }
            })
        );

    /** Signs in and returns the browser's cookies. */
    const signIn = async (surface: keyof typeof SURFACES, rememberMe = true) => {
        const response = await call({
            surface,
            path: '/sign-in/email',
            init: {
                method: 'POST',
                body: JSON.stringify({
                    email: 'staff@example.com',
                    password: PASSWORD,
                    rememberMe
                })
            }
        });
        expect(response.status).toBe(200);
        return response.headers.getSetCookie().map((line) => line.split(';')[0] ?? '');
    };

    /** Whether the session behind the cookies is still accepted after `hours`. */
    const isAliveAfter = async (
        surface: keyof typeof SURFACES,
        cookies: readonly string[],
        hours: number
    ) => {
        vi.setSystemTime(start.getTime() + hours * HOUR);
        const response = await call({
            surface,
            path: '/get-session',
            init: {
                headers: {
                    cookie: cookies.filter((pair) => !pair.includes('session_data')).join('; ')
                }
            }
        });
        return (await response.json()) !== null;
    };

    it('ends an admin session 12 hours after sign-in even when it is used all along', async () => {
        // Arrange
        const cookies = await signIn('admin');

        // Act / Assert
        for (const hours of [1, 6, 11, 11.9]) {
            expect(await isAliveAfter('admin', cookies, hours), `${hours} h`).toBe(true);
        }
        expect(await isAliveAfter('admin', cookies, 12.01)).toBe(false);
    });

    it('ends an admin session at 12 hours also without "remember me"', async () => {
        // Arrange: Better Auth gives these a fixed 24 hours of its own.
        const cookies = await signIn('admin', false);

        // Act / Assert
        expect(await isAliveAfter('admin', cookies, 11.9)).toBe(true);
        expect(await isAliveAfter('admin', cookies, 12.01)).toBe(false);
    });

    it('sets no session cache cookie on the admin', async () => {
        // Act
        const cookies = await signIn('admin');

        // Assert
        expect(cookies.some((pair) => /session_data=./.test(pair))).toBe(false);
    });

    it('keeps the web at 7 days, renewed with use, with its cache cookie', async () => {
        // Arrange
        const idle = await signIn('web');
        const used = await signIn('web');

        // Act / Assert
        expect(idle.some((pair) => /session_data=./.test(pair))).toBe(true);
        expect(await isAliveAfter('web', used, 6 * 24)).toBe(true);
        expect(await isAliveAfter('web', idle, 7 * 24 + 0.1)).toBe(false);
        expect(await isAliveAfter('web', used, 12 * 24)).toBe(true);
    });
});
