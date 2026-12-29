/**
 * @file login-audit-surface.test.ts
 * @description HOS-3795 (AC-F7b-5.4): the security log says whether a sign-in or a password
 * change went through the panel or the web, and its IP comes from `getClientIp`, never from a
 * header the browser can forge. The rate-limit and auth middlewares are the real ones.
 */
import { inspect } from 'node:util';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    auditLog: vi.fn(),
    signIn: vi.fn(),
    checkLockout: vi.fn(),
    recordFailedAttempt: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    withServiceTransaction: vi.fn(async () => ({ revokedCount: 1 }))
}));
vi.mock('@repo/db', async (importOriginal) => {
    const chain = {
        from: () => chain,
        where: () => chain,
        limit: async () => [{ id: 'account-1', password: 'hashed' }]
    };
    return {
        ...(await importOriginal<typeof import('@repo/db')>()),
        accounts: { id: 'id', userId: 'user_id', providerId: 'provider_id' },
        getDb: () => ({ select: () => chain })
    };
});
vi.mock('bcryptjs', () => ({ compare: async () => true, hash: async () => 'new-hash' }));
vi.mock('../../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            NODE_ENV: 'production',
            HOSPEDA_DISABLE_AUTH: false,
            HOSPEDA_ADMIN_URL: 'https://admin.example.test'
        },
        getRateLimitConfig: () => ({ trustProxy: true, trustedProxies: [] })
    };
});
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/audit-logger')>()),
    auditLog: mocks.auditLog
}));
vi.mock('../../../src/utils/route-factory', () => ({
    createSimpleRoute: (config: { handler: unknown }) => config.handler
}));
vi.mock('../../../src/lib/auth-deleted-user-guard', () => ({
    isUserAccessRefused: async () => false
}));
vi.mock('../../../src/lib/auth-instance', () => ({
    getAuthForSurface: ({ surface }: { surface: 'web' | 'admin' }) => ({
        handler: mocks.signIn,
        api: {
            getSession: async () => ({
                session: { id: `session-${surface}`, userId: `user-${surface}`, surface },
                user: { id: `user-${surface}`, email: `${surface}@example.test` }
            })
        }
    })
}));
vi.mock('../../../src/middlewares/auth-lockout', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/middlewares/auth-lockout')>()),
    checkLockout: mocks.checkLockout,
    recordFailedAttempt: mocks.recordFailedAttempt,
    resetLockout: async () => undefined
}));

import { authMiddleware } from '../../../src/middlewares/auth';
import { changePasswordRoute } from '../../../src/routes/auth/change-password';
import { createBetterAuthRouter } from '../../../src/routes/auth/handler';
import type { AppBindings } from '../../../src/types';
import { apiLogger } from '../../../src/utils/logger';

const FORGED = '6.6.6.6';
/** A caller that reaches the API without the proxy. */
const DIRECT = { incoming: { socket: { remoteAddress: '198.51.100.7' } } };
/** The reverse proxy, on its private address. */
const PROXIED = { incoming: { socket: { remoteAddress: '10.0.0.2' } } };
const SURFACES = ['web', 'admin'] as const;

/** The only entry written to the security log. */
const loggedEntry = () => {
    expect(mocks.auditLog).toHaveBeenCalledTimes(1);
    return mocks.auditLog.mock.calls[0]?.[0];
};

describe('AC-F7b-5.4: sign-in', () => {
    const signIn = (surface: 'web' | 'admin') =>
        createBetterAuthRouter({ surface }).request(
            '/sign-in/email',
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-forwarded-for': '203.0.113.9'
                },
                body: JSON.stringify({ email: 'staff@example.test' })
            },
            PROXIED
        );

    beforeEach(() => {
        mocks.auditLog.mockReset();
        mocks.checkLockout.mockResolvedValue({ locked: false, retryAfter: 0 });
        mocks.recordFailedAttempt.mockResolvedValue({ attemptNumber: 2, locked: false });
        mocks.signIn.mockImplementation(async () => new Response('{}', { status: 200 }));
    });

    it.each(SURFACES)('records a successful one with surface %s', async (surface) => {
        await signIn(surface);

        expect(loggedEntry()).toMatchObject({
            auditEvent: 'auth.login.success',
            surface,
            ip: '203.0.113.9'
        });
    });

    it.each(SURFACES)('records a failed one with surface %s', async (surface) => {
        mocks.signIn.mockImplementation(async () => new Response('{}', { status: 401 }));

        await signIn(surface);

        expect(loggedEntry()).toMatchObject({ auditEvent: 'auth.login.failed', surface });
    });

    it.each(SURFACES)('records a lockout with surface %s', async (surface) => {
        mocks.checkLockout.mockResolvedValue({ locked: true, retryAfter: 60 });

        await signIn(surface);

        expect(loggedEntry()).toMatchObject({ auditEvent: 'auth.lockout', surface });
    });

    it('leaves the email and IP out of the general log when something fails', async () => {
        const redisError = Object.assign(new Error('READONLY'), {
            command: { name: 'get', args: ['lockout:staff@example.test:203.0.113.9'] }
        });
        mocks.checkLockout.mockRejectedValue(redisError);
        mocks.recordFailedAttempt.mockRejectedValue(redisError);
        const warn = vi.spyOn(apiLogger, 'warn').mockImplementation(() => undefined);

        for (const status of [401, 500]) {
            mocks.signIn.mockImplementation(async () => new Response('{}', { status }));
            await signIn('admin');
        }

        const calls = warn.mock.calls;
        warn.mockRestore();
        expect(calls).toHaveLength(4);
        const text = inspect(calls, { depth: null });
        expect(text).toContain("surface: 'admin'");
        expect(text).not.toMatch(/staff@example|203\.0\.113\.9/);
    });
});

describe('AC-F7b-5.4: password change with an open session', () => {
    const app = new Hono<AppBindings>();
    app.use(authMiddleware());
    app.post('/api/v1/protected/auth/change-password', async (c) =>
        c.json(await (changePasswordRoute as unknown as (ctx: typeof c) => Promise<object>)(c))
    );
    const change = async (
        surface: 'web' | 'admin',
        input: { readonly bindings: typeof DIRECT; readonly headers: Record<string, string> }
    ) => {
        const response = await app.request(
            '/api/v1/protected/auth/change-password',
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    ...(surface === 'admin'
                        ? { 'x-hospeda-surface': 'admin', origin: 'https://admin.example.test' }
                        : {}),
                    ...input.headers
                },
                body: JSON.stringify({
                    currentPassword: 'Password123!',
                    newPassword: 'Password456!'
                })
            },
            input.bindings
        );
        expect(response.status).toBe(200);
    };

    beforeEach(() => {
        mocks.auditLog.mockReset();
    });

    it.each(SURFACES)('records person, surface and IP from %s', async (surface) => {
        await change(surface, {
            bindings: PROXIED,
            headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': FORGED }
        });

        expect(loggedEntry()).toEqual({
            auditEvent: 'auth.password.changed',
            actorId: `user-${surface}`,
            surface,
            ip: '203.0.113.9',
            revokedCount: 1
        });
    });

    it('never records an invented x-forwarded-for', async () => {
        await change('web', { bindings: DIRECT, headers: { 'x-forwarded-for': FORGED } });

        expect(JSON.stringify(loggedEntry())).not.toContain(FORGED);
        // Nor the address of a caller that skips the proxy: only a vetted one is kept (HOS-4419).
        expect(loggedEntry()).toHaveProperty('ip', undefined);
    });
});
