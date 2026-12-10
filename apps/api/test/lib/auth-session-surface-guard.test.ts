/**
 * @file auth-session-surface-guard.test.ts
 * @description HOS-2766 T-025 (AC-6): the Better Auth plugin that refuses a
 * session minted by another surface on EVERY endpoint of the instance it is
 * installed on, `get-session` and `sign-out` included.
 *
 * `createAuthMiddleware` is replaced by the identity so the hook handler can
 * be called with a plain context, and `getSessionFromCtx` is controlled by the
 * test. `APIError` stays real, because its status and `code` are the contract.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    session: null as null | { session: Record<string, unknown>; user: { id: string } },
    lookups: 0
}));

vi.mock('better-auth/api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('better-auth/api')>()),
    createAuthMiddleware: (handler: unknown) => handler,
    getSessionFromCtx: async () => {
        state.lookups += 1;
        return state.session;
    }
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }
}));

import { APIError } from 'better-auth/api';
import { createSessionSurfaceGuard } from '../../src/lib/auth-session-surface-guard';

type Hook = {
    readonly matcher: (ctx: unknown) => boolean;
    readonly handler: (ctx: unknown) => Promise<unknown>;
};

const hookOf = (surface: 'web' | 'admin'): Hook => {
    const plugin = createSessionSurfaceGuard({ surface });
    const hook = plugin.hooks?.before?.[0];
    if (!hook) throw new Error('guard has no before hook');
    return hook as unknown as Hook;
};

const withSession = (surface: string | undefined) => {
    state.session = {
        session: { id: 's-1', userId: 'u-1', ...(surface === undefined ? {} : { surface }) },
        user: { id: 'u-1' }
    };
};

const run = (hook: Hook, path: string, method = 'GET') =>
    hook.handler({ path, request: new Request(`http://localhost${path}`, { method }) });

describe('createSessionSurfaceGuard', () => {
    beforeEach(() => {
        state.session = null;
        state.lookups = 0;
    });

    it('has a stable plugin id and matches every endpoint', () => {
        // Arrange
        const plugin = createSessionSurfaceGuard({ surface: 'admin' });
        const hook = hookOf('admin');

        // Assert
        expect(plugin.id).toBe('hospeda-session-surface-guard');
        expect(hook.matcher({ path: '/get-session' })).toBe(true);
        expect(hook.matcher({ path: '/anything' })).toBe(true);
    });

    it.each([
        ['/get-session', 'GET'],
        ['/sign-out', 'POST'],
        ['/sign-in/email', 'POST']
    ])('refuses a web session on admin %s with 401 SESSION_SURFACE_MISMATCH', async (path, method) => {
        // Arrange
        withSession('web');

        // Act
        const result = run(hookOf('admin'), path, method);

        // Assert
        await expect(result).rejects.toBeInstanceOf(APIError);
        await expect(run(hookOf('admin'), path, method)).rejects.toMatchObject({
            statusCode: 401,
            body: { code: 'SESSION_SURFACE_MISMATCH' }
        });
    });

    it('refuses a session that carries no surface at all', async () => {
        // Arrange
        withSession(undefined);

        // Act / Assert
        await expect(run(hookOf('admin'), '/get-session')).rejects.toMatchObject({
            statusCode: 401,
            body: { code: 'SESSION_SURFACE_MISMATCH' }
        });
    });

    it('lets a session of its own surface through', async () => {
        // Arrange
        withSession('admin');

        // Act / Assert
        await expect(run(hookOf('admin'), '/get-session')).resolves.toBeUndefined();
        await expect(run(hookOf('admin'), '/sign-out', 'POST')).resolves.toBeUndefined();
    });

    it('lets a request without a session through (the endpoint decides)', async () => {
        // Arrange
        state.session = null;

        // Act / Assert
        await expect(run(hookOf('admin'), '/sign-in/email', 'POST')).resolves.toBeUndefined();
        expect(state.lookups).toBe(1);
    });

    it('works for any surface: a web guard refuses an admin session', async () => {
        // Arrange
        withSession('admin');

        // Act / Assert
        await expect(run(hookOf('web'), '/get-session')).rejects.toMatchObject({
            statusCode: 401,
            body: { code: 'SESSION_SURFACE_MISMATCH' }
        });
    });
});
