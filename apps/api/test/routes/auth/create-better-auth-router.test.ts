/**
 * @file create-better-auth-router.test.ts
 * @description `createBetterAuthRouter({ surface })` picks the Better Auth
 * instance of its surface and registers the lockout-protected routes that
 * surface needs (HOS-2766 T-010).
 *
 * - Sign-in lockout runs on every surface with the surface, the email
 *   and the caller's address, so each app counts on its own (HOS-4424).
 * - Forgot-password, sign-up and resend-verification wrappers, and the OAuth
 *   failure observation, are web-only.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    handler: vi.fn(async () => new Response('{"ok":true}', { status: 200 })),
    getAuthForSurface: vi.fn(),
    checkLockout: vi.fn(async () => ({ locked: false, retryAfter: 0 })),
    checkLockoutByKey: vi.fn(async () => ({ locked: false, retryAfter: 0 })),
    recordFailedAttempt: vi.fn(async () => ({ attemptNumber: 1, locked: false })),
    recordFailedAttemptByKey: vi.fn(async () => ({ attemptNumber: 1, locked: false })),
    resetLockout: vi.fn(async () => undefined),
    captureMessage: vi.fn(),
    withSignupNewsletterIp: vi.fn(async ({ dispatch }: { dispatch: () => Promise<Response> }) =>
        dispatch()
    )
}));

vi.mock('../../../src/lib/auth-instance', () => ({
    getAuthForSurface: (...args: unknown[]) => {
        mocks.getAuthForSurface(...args);
        return { handler: mocks.handler };
    }
}));
vi.mock('../../../src/middlewares/auth-lockout', () => ({
    checkLockout: mocks.checkLockout,
    checkLockoutByKey: mocks.checkLockoutByKey,
    recordFailedAttempt: mocks.recordFailedAttempt,
    recordFailedAttemptByKey: mocks.recordFailedAttemptByKey,
    resetLockout: mocks.resetLockout
}));
vi.mock('../../../src/lib/sentry', () => ({ Sentry: { captureMessage: mocks.captureMessage } }));
vi.mock('../../../src/middlewares/rate-limit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/middlewares/rate-limit')>()),
    getClientIp: () => '203.0.113.9'
}));
vi.mock('../../../src/lib/auth-newsletter', () => ({
    withSignupNewsletterIp: mocks.withSignupNewsletterIp
}));

import { createBetterAuthRouter } from '../../../src/routes/auth/handler';

const post = (router: ReturnType<typeof createBetterAuthRouter>, path: string) =>
    router.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'Staff@Example.com' })
    });

describe('createBetterAuthRouter', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockClear();
        }
        mocks.handler.mockImplementation(async () => new Response('{"ok":true}', { status: 200 }));
    });

    it.each([
        'web',
        'admin'
    ] as const)('runs the sign-in lockout and uses the %s instance', async (surface) => {
        // Arrange
        const router = createBetterAuthRouter({ surface });
        const attempt = { surface, email: 'staff@example.com', ip: '203.0.113.9' };

        // Act
        const response = await post(router, '/sign-in/email');

        // Assert
        expect(response.status).toBe(200);
        expect(mocks.checkLockout).toHaveBeenCalledWith(attempt);
        expect(mocks.getAuthForSurface).toHaveBeenCalledWith({ surface });
        expect(mocks.handler).toHaveBeenCalledTimes(1);
        expect(mocks.resetLockout).toHaveBeenCalledWith(attempt);
    });

    it.each([
        '/request-password-reset',
        '/sign-up/email',
        '/send-verification-email'
    ])('wraps %s with a lockout on web', async (path) => {
        // Arrange
        const router = createBetterAuthRouter({ surface: 'web' });

        // Act
        await post(router, path);

        // Assert
        expect(mocks.checkLockoutByKey).toHaveBeenCalledTimes(1);
        expect(mocks.recordFailedAttemptByKey).toHaveBeenCalledTimes(1);
        expect(mocks.handler).toHaveBeenCalledTimes(1);
    });

    it.each([
        '/request-password-reset',
        '/sign-up/email',
        '/send-verification-email'
    ])('passes %s straight through on admin, with no lockout wrapper', async (path) => {
        // Arrange
        const router = createBetterAuthRouter({ surface: 'admin' });

        // Act
        await post(router, path);

        // Assert
        expect(mocks.checkLockoutByKey).not.toHaveBeenCalled();
        expect(mocks.recordFailedAttemptByKey).not.toHaveBeenCalled();
        expect(mocks.handler).toHaveBeenCalledTimes(1);
    });

    it('observes OAuth callback failures on web only', async () => {
        // Arrange
        const failure = () =>
            new Response(null, {
                status: 302,
                headers: { Location: 'https://web.example/es/auth/signin/?error=access_denied' }
            });
        mocks.handler.mockImplementation(async () => failure() as never);
        const web = createBetterAuthRouter({ surface: 'web' });
        const admin = createBetterAuthRouter({ surface: 'admin' });

        // Act
        await web.request('/callback/google?error=access_denied');
        const webCalls = mocks.captureMessage.mock.calls.length;
        await admin.request('/callback/google?error=access_denied');

        // Assert
        expect(webCalls).toBe(1);
        expect(mocks.captureMessage.mock.calls.length).toBe(webCalls);
    });

    it('captures the signup newsletter IP on web for sign-up and the catch-all', async () => {
        // Arrange
        const router = createBetterAuthRouter({ surface: 'web' });

        // Act
        await post(router, '/sign-up/email');
        const afterSignUp = mocks.withSignupNewsletterIp.mock.calls.length;
        await router.request('/get-session');

        // Assert
        expect(afterSignUp).toBe(1);
        expect(mocks.withSignupNewsletterIp).toHaveBeenCalledTimes(2);
    });

    it('does not capture the signup newsletter IP on a non-web catch-all', async () => {
        // Arrange
        const router = createBetterAuthRouter({ surface: 'admin' });

        // Act
        await router.request('/get-session');

        // Assert
        expect(mocks.handler).toHaveBeenCalledTimes(1);
        expect(mocks.withSignupNewsletterIp).not.toHaveBeenCalled();
    });
});
