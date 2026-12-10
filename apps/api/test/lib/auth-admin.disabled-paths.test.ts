/**
 * @file auth-admin.disabled-paths.test.ts
 * @description HOS-2766 T-026/T-028 (AC-3, R-6): the admin Better Auth
 * instance serves only {@link ADMIN_AUTH_ALLOWED_PATHS} over HTTP.
 *
 * Blind spot (documented, not testable here): Better Auth matches
 * `disabledPaths` by exact path equality, so the endpoints with a path
 * parameter ({@link ADMIN_AUTH_PARAMETRISED_PATHS}) cannot be switched off.
 * They are inert on the admin instance (no social providers, no reset mail).
 */

import { ADMIN_AUTH_BASE_PATH } from '@repo/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
    ADMIN_AUTH_ALLOWED_PATHS,
    ADMIN_AUTH_DISABLED_PATHS,
    ADMIN_AUTH_PARAMETRISED_PATHS,
    getAdminAuth,
    resetAdminAuth
} from '../../src/lib/auth-admin';
import { validateApiEnv } from '../../src/utils/env';
import { resetAuthMemoryStore } from '../helpers/mcp-real-auth';

/** Every HTTP path the built admin instance exposes (server-only endpoints have none). */
const exposedPaths = (): string[] =>
    Object.values(getAdminAuth().api as Record<string, { readonly path?: unknown }>)
        .map((endpoint) => endpoint.path)
        .filter((path): path is string => typeof path === 'string');

describe('admin Better Auth path lists', () => {
    it('allows exactly sign-in, sign-out, get-session, ok and error', () => {
        expect([...ADMIN_AUTH_ALLOWED_PATHS].sort()).toEqual(
            ['/error', '/get-session', '/ok', '/sign-in/email', '/sign-out'].sort()
        );
    });

    it('disables every endpoint the spec names, the per-user session ones included', () => {
        // Arrange
        const required = [
            '/sign-up/email',
            '/request-password-reset',
            '/reset-password',
            '/send-verification-email',
            '/verify-email',
            '/sign-in/social',
            '/update-user',
            '/change-email',
            '/change-password',
            '/set-password',
            '/delete-user',
            '/list-sessions',
            '/revoke-session',
            '/revoke-sessions',
            '/revoke-other-sessions',
            '/update-session',
            '/link-social',
            '/unlink-account',
            '/list-accounts',
            '/refresh-token',
            '/get-access-token',
            '/account-info'
        ];

        // Assert
        for (const path of required) {
            expect(ADMIN_AUTH_DISABLED_PATHS, path).toContain(path);
        }
    });

    it('keeps the three lists disjoint and free of duplicates', () => {
        // Arrange
        const all = [
            ...ADMIN_AUTH_ALLOWED_PATHS,
            ...ADMIN_AUTH_DISABLED_PATHS,
            ...ADMIN_AUTH_PARAMETRISED_PATHS
        ];

        // Assert
        expect(new Set(all).size).toBe(all.length);
    });

    it('declares as parametrised only paths with a parameter, and disables none of them', () => {
        for (const path of ADMIN_AUTH_PARAMETRISED_PATHS) {
            expect(path).toContain('/:');
        }
        for (const path of ADMIN_AUTH_DISABLED_PATHS) {
            expect(path).not.toContain(':');
        }
    });
});

describe('admin Better Auth endpoints fail closed (T-028)', () => {
    beforeAll(() => {
        validateApiEnv();
        resetAuthMemoryStore();
        resetAdminAuth();
    });

    afterAll(() => {
        resetAdminAuth();
    });

    it('enumerates a non-trivial endpoint set (the enumeration itself works)', () => {
        expect(exposedPaths().length).toBeGreaterThan(20);
        expect(exposedPaths()).toContain('/sign-in/email');
    });

    it('every exposed path is allowed, disabled, or a declared parametrised path', () => {
        // Arrange
        const known = new Set<string>([
            ...ADMIN_AUTH_ALLOWED_PATHS,
            ...ADMIN_AUTH_DISABLED_PATHS,
            ...ADMIN_AUTH_PARAMETRISED_PATHS
        ]);

        // Act
        const unknown = exposedPaths().filter((path) => !known.has(path));

        // Assert: a Better Auth upgrade added an endpoint. Decide whether the
        // admin needs it; if not, add it to ADMIN_AUTH_DISABLED_PATHS.
        expect(unknown).toEqual([]);
    });

    it('lists no disabled path the instance does not expose (stale entries)', () => {
        // Arrange
        const exposed = new Set(exposedPaths());

        // Act
        const stale = ADMIN_AUTH_DISABLED_PATHS.filter(
            (path) => !exposed.has(path) && path !== '/set-password'
        );

        // Assert: `/set-password` is server-only in Better Auth 1.7.25 (no HTTP
        // path) and stays listed because the spec names it.
        expect(stale).toEqual([]);
    });

    /** The first HTTP method the endpoint declares, so a 404 is never a method mismatch. */
    const methodOf = (path: string): string => {
        const endpoint = Object.values(
            getAdminAuth().api as Record<
                string,
                { readonly path?: unknown; readonly options?: { readonly method?: unknown } }
            >
        ).find((candidate) => candidate.path === path);
        const method = endpoint?.options?.method;
        return (Array.isArray(method) ? method[0] : method) === 'GET' ? 'GET' : 'POST';
    };

    const post = (path: string) => {
        const method = methodOf(path);
        return getAdminAuth().handler(
            new Request(`http://localhost:3001${ADMIN_AUTH_BASE_PATH}${path}`, {
                method,
                headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
                ...(method === 'POST' ? { body: '{}' } : {})
            })
        );
    };

    it('an allowed endpoint does not answer 404 (the 404 below is the disable, not the router)', async () => {
        // Act
        const response = await post('/sign-in/email');

        // Assert
        expect(response.status).not.toBe(404);
    });

    it.each([...ADMIN_AUTH_DISABLED_PATHS])('answers 404 over HTTP on %s', async (path) => {
        // Act
        const response = await post(path);

        // Assert
        expect(response.status).toBe(404);
    });
});
