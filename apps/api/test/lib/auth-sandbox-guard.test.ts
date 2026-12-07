/**
 * HOS-2184 — the Better Auth `hooks.before` sandbox guard
 * (`src/lib/auth-sandbox-guard.ts`), over a REAL Better Auth instance (memory
 * adapter, same harness as `test/routes/mcp/mcp-oauth-real-client.test.ts`)
 * served by the real `initApp()`.
 *
 * The HTTP guard is replaced by a pass-through on purpose: this file simulates
 * the fail-open the plugin exists for (`middlewares/auth.ts` swallows a
 * `getSession` failure and the HTTP guard sees a guest), so whatever refuses
 * here is the plugin alone. `readSandboxAccountFlag` is the flag read the
 * plugin makes per request; the test controls its answer.
 */

import { ServiceErrorCode } from '@repo/schemas';
import type { MiddlewareHandler } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { flag } = vi.hoisted(() => ({
    flag: { isSandbox: true, readFails: false, reads: 0 }
}));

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
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    getUserRoles: vi.fn(async () => ['USER'])
}));
vi.mock('../../src/lib/sandbox-account', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/lib/sandbox-account')>()),
    // The HTTP layer "missed" it (the fail-open being simulated).
    resolveSandboxAccountFlag: async () => false,
    readSandboxAccountFlag: async () => {
        flag.reads += 1;
        if (flag.readFails) throw new Error('connection reset');
        return flag.isSandbox;
    }
}));
vi.mock('../../src/middlewares/sandbox-account-guard', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/middlewares/sandbox-account-guard')>()),
    sandboxAccountGuard: (): MiddlewareHandler => async (_c, next) => {
        await next();
    }
}));

import { initApp } from '../../src/app';
import { getAuth, resetAuth } from '../../src/lib/auth';
import { env, validateApiEnv } from '../../src/utils/env';
import {
    authMemoryStore,
    dbLiveUser,
    resetAuthMemoryStore,
    toCookieHeader
} from '../helpers/mcp-real-auth';

const API = 'http://localhost:3001';
const EMAIL = 'demo.reviewer@example.com';
const PASSWORD = ['Password', '123!'].join('');
const state = { cookie: '', userId: '' };

const post = (path: string, body: unknown, withCookie = true) =>
    initApp().request(`${API}${path}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            origin: API,
            ...(withCookie ? { cookie: state.cookie } : {})
        },
        body: JSON.stringify(body)
    });

const storedName = (): unknown =>
    (authMemoryStore.user as Record<string, unknown>[]).find((row) => row.id === state.userId)
        ?.displayName;

describe('Better Auth sandbox guard (HOS-2184)', () => {
    const original = {
        disableAuth: undefined as boolean | undefined,
        allowMockActor: undefined as boolean | undefined
    };

    beforeAll(async () => {
        validateApiEnv();
        original.disableAuth = env.HOSPEDA_DISABLE_AUTH;
        original.allowMockActor = env.HOSPEDA_ALLOW_MOCK_ACTOR;
        env.HOSPEDA_DISABLE_AUTH = false;
        env.HOSPEDA_ALLOW_MOCK_ACTOR = false;
        resetAuth();
        resetAuthMemoryStore();
        await getAuth().$context;

        const signUp = await post(
            '/api/auth/sign-up/email',
            { email: EMAIL, password: PASSWORD, name: 'Demo Reviewer' },
            false
        );
        expect(signUp.status, await signUp.clone().text()).toBe(200);
        const user = (authMemoryStore.user as Record<string, unknown>[])[0] as Record<
            string,
            unknown
        >;
        user.emailVerified = true;
        state.userId = user.id as string;
        dbLiveUser.current = {
            id: state.userId,
            name: 'Demo Reviewer',
            email: EMAIL,
            image: null,
            emailVerified: true,
            mustChangePassword: false,
            deletedAt: null,
            banned: false,
            banExpires: null
        };
    });

    beforeEach(async () => {
        flag.isSandbox = true;
        flag.readFails = false;
        flag.reads = 0;
        // Sign-in is allowlisted, and a fresh session per test keeps sign-out isolated.
        const signIn = await post('/api/auth/sign-in/email', { email: EMAIL, password: PASSWORD });
        expect(signIn.status).toBe(200);
        state.cookie = toCookieHeader(signIn);
    });

    afterAll(() => {
        env.HOSPEDA_DISABLE_AUTH = original.disableAuth as boolean;
        env.HOSPEDA_ALLOW_MOCK_ACTOR = original.allowMockActor as boolean;
        dbLiveUser.current = null;
        resetAuth();
    });

    it('refuses update-user for a sandbox session with 403 SANDBOX_ACCOUNT_READ_ONLY and changes nothing', async () => {
        // Act
        const res = await post('/api/auth/update-user', { name: 'Renamed by reviewer' });
        const body = (await res.json()) as { code?: string };

        // Assert
        expect(res.status).toBe(403);
        expect(body.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
        expect(storedName()).toBe('Demo Reviewer');
        expect(flag.reads).toBeGreaterThan(0);
    });

    it.each([
        '/api/auth/change-password',
        '/api/auth/change-email',
        '/api/auth/delete-user'
    ])('refuses %s for a sandbox session', async (path) => {
        // Act
        const res = await post(path, {
            newPassword: 'Another123!',
            currentPassword: PASSWORD,
            newEmail: 'other@example.com'
        });
        const body = (await res.json()) as { code?: string };

        // Assert
        expect(res.status).toBe(403);
        expect(body.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
    });

    it('fails closed with 503 when the flag cannot be read', async () => {
        // Arrange
        flag.readFails = true;

        // Act
        const res = await post('/api/auth/update-user', { name: 'Renamed by reviewer' });

        // Assert
        expect(res.status).toBe(503);
        expect(storedName()).toBe('Demo Reviewer');
    });

    it('lets a sandbox session sign out (allowlisted) without reading the flag', async () => {
        // Act
        const res = await post('/api/auth/sign-out', {});

        // Assert
        expect(res.status).toBe(200);
        expect(flag.reads).toBe(0);
    });

    it('does not affect a regular account', async () => {
        // Arrange
        flag.isSandbox = false;

        // Act
        const res = await post('/api/auth/update-user', { name: 'Regular rename' });

        // Assert
        expect(res.status).toBe(200);
        expect(storedName()).toBe('Regular rename');

        // Cleanup for the remaining tests
        const user = (authMemoryStore.user as Record<string, unknown>[]).find(
            (row) => row.id === state.userId
        ) as Record<string, unknown>;
        user.displayName = 'Demo Reviewer';
    });
});
