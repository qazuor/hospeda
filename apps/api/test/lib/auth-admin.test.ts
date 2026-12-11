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

import { ADMIN_AUTH_BASE_PATH } from '@repo/config';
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

import {
    ADMIN_AUTH_DISABLED_PATHS,
    buildAdminAuth,
    getAdminAuth,
    resetAdminAuth
} from '../../src/lib/auth-admin';
import { getAuthForSurface } from '../../src/lib/auth-instance';
import { env, validateApiEnv } from '../../src/utils/env';
import { resetAuthMemoryStore } from '../helpers/mcp-real-auth';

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
