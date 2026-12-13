/**
 * HOS-2184: a sandbox (demo) account is read-only on EVERY state-changing
 * route of the live app, except a frozen allowlist.
 *
 * The routes are enumerated from `initApp().routes`, the same source the
 * route manifest is generated from (`test/route-manifest/route-manifest.test.ts`),
 * so a mutation route registered tomorrow from any folder is covered without
 * touching this file. Each one is requested with a sandbox actor and must
 * answer 403 `SANDBOX_ACCOUNT_READ_ONLY`; a route mounted AFTER `initApp()`
 * proves the refusal comes from the global guard (deny-by-default) and not
 * from the routes themselves.
 *
 * The actor middleware is replaced by one that sets the actor named by the
 * `x-test-actor` header, so the guard sees exactly what `actorMiddleware`
 * hands it in production: an actor carrying `isSandboxAccount`.
 */

import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { MiddlewareHandler } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const { SANDBOX_USER_ID } = vi.hoisted(() => ({
    SANDBOX_USER_ID: '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a'
}));

vi.mock('../../src/middlewares/actor', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/middlewares/actor')>();
    const { createGuestActor } = await import('../../src/utils/actor');
    const fixtureActor = (isSandboxAccount: boolean): Actor => ({
        id: SANDBOX_USER_ID,
        roles: [RoleEnum.HOST],
        permissions: Object.values(PermissionEnum),
        emailVerified: true,
        isSandboxAccount
    });
    const actorMiddleware = (): MiddlewareHandler => async (c, next) => {
        const kind = c.req.header('x-test-actor');
        c.set(
            'actor',
            kind === 'sandbox'
                ? fixtureActor(true)
                : kind === 'regular'
                  ? fixtureActor(false)
                  : createGuestActor()
        );
        await next();
    };
    return { ...actual, actorMiddleware };
});

import { initApp } from '../../src/app';
import {
    isAllowedForSandboxActor,
    SANDBOX_SAFE_METHODS,
    SANDBOX_WRITE_ALLOWLIST
} from '../../src/middlewares/sandbox-account-guard';
import { validateApiEnv } from '../../src/utils/env';

type Route = { readonly method: string; readonly path: string };

/** The frozen allowlist. Widening it must be a reviewed change of this file. */
const EXPECTED_ALLOWLIST: readonly string[] = [
    'POST /api/auth/sign-in/email',
    'POST /api/auth/sign-out',
    // HOS-2766: the admin panel's own Better Auth instance.
    'POST /api/admin-auth/sign-in/email',
    'POST /api/admin-auth/sign-out',
    'POST /api/v1/public/auth/signout',
    'POST /api/auth/oauth2/consent',
    'POST /api/auth/oauth2/authorize',
    'POST /api/auth/oauth2/token',
    'POST /api/auth/oauth2/register',
    'POST /api/auth/oauth2/revoke',
    'POST /mcp',
    'DELETE /mcp'
];

/**
 * Better Auth mounts one wildcard (`POST /api/auth/*`); these are the account
 * mutations behind it that a reviewer must never reach.
 */
const BETTER_AUTH_MUTATIONS: readonly string[] = [
    '/api/auth/update-user',
    '/api/auth/change-email',
    '/api/auth/change-password',
    '/api/auth/set-password',
    '/api/auth/delete-user',
    '/api/auth/revoke-sessions',
    '/api/auth/oauth2/delete-consent',
    '/api/auth/oauth2/update-consent',
    // HOS-2766: the admin instance is behind the same global guard.
    '/api/admin-auth/update-user',
    '/api/admin-auth/change-password',
    '/api/admin-auth/delete-user'
];

const SAMPLE_ID = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';

/** Fills every `:param` (and `:param{regex}`) with a UUID and `*` with a segment. */
const concretePath = (path: string): string =>
    path.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?/g, SAMPLE_ID).replace(/\*/g, 'probe');

const PROBE_PATH = '/api/v1/protected/__sandbox-guard-probe';

let app: ReturnType<typeof initApp>;
let mutationRoutes: Route[];

const send = (input: {
    readonly method: string;
    readonly path: string;
    readonly actor: 'sandbox' | 'regular' | 'guest';
}) =>
    app.request(input.path, {
        method: input.method,
        headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            'user-agent': 'vitest-sandbox-guard',
            ...(input.actor === 'guest' ? {} : { 'x-test-actor': input.actor })
        },
        ...(input.method === 'GET' || input.method === 'HEAD' ? {} : { body: '{}' })
    });

beforeAll(() => {
    validateApiEnv();
    app = initApp();
    mutationRoutes = [
        ...new Map(
            app.routes
                .filter(
                    (route) => route.method !== 'ALL' && !SANDBOX_SAFE_METHODS.has(route.method)
                )
                .map(({ method, path }) => [`${method} ${path}`, { method, path }])
        ).values()
    ];
    // Mounted AFTER initApp(): only a global guard can refuse it.
    app.post(PROBE_PATH, (c) => c.json({ success: true, data: { reached: true } }));
    app.get(PROBE_PATH, (c) => c.json({ success: true, data: { reached: true } }));
});

describe('sandbox account guard over the live route table (HOS-2184)', () => {
    it('enumerates the live mutation routes (not vacuous)', () => {
        // Assert
        expect(mutationRoutes.length).toBeGreaterThan(500);
        expect(mutationRoutes).toContainEqual({
            method: 'POST',
            path: '/api/v1/protected/conversations/initiate'
        });
    });

    it('freezes the allowlist to exactly the expected method + path pairs', () => {
        // Act
        const actual = SANDBOX_WRITE_ALLOWLIST.map((entry) => `${entry.method} ${entry.path}`);

        // Assert
        expect([...actual].sort()).toEqual([...EXPECTED_ALLOWLIST].sort());
        for (const entry of SANDBOX_WRITE_ALLOWLIST) {
            expect(
                entry.why.length,
                `${entry.method} ${entry.path} explains itself`
            ).toBeGreaterThan(10);
        }
    });

    it('every allowlisted pair maps to a registered route (or the Better Auth wildcard)', () => {
        // Arrange
        const registered = new Set(mutationRoutes.map((route) => `${route.method} ${route.path}`));

        // Assert
        for (const entry of SANDBOX_WRITE_ALLOWLIST) {
            const key = `${entry.method} ${entry.path}`;
            const coveredByAuthWildcard =
                (entry.path.startsWith('/api/auth/') && registered.has('POST /api/auth/*')) ||
                (entry.path.startsWith('/api/admin-auth/') &&
                    registered.has('POST /api/admin-auth/*'));
            expect(registered.has(key) || coveredByAuthWildcard, key).toBe(true);
        }
    });

    it('refuses a sandbox actor with 403 SANDBOX_ACCOUNT_READ_ONLY on every non-allowlisted mutation route', async () => {
        // Arrange
        const targets = mutationRoutes
            .map((route) => ({ method: route.method, path: concretePath(route.path) }))
            .filter((target) => !isAllowedForSandboxActor(target));
        const leaks: string[] = [];

        // Act
        for (const target of targets) {
            const response = await send({ ...target, actor: 'sandbox' });
            const body = (await response.json().catch(() => null)) as {
                error?: { code?: string };
            } | null;
            if (
                response.status !== 403 ||
                body?.error?.code !== ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY
            ) {
                leaks.push(`${target.method} ${target.path} -> ${response.status}`);
            }
        }

        // Assert
        expect(targets.length).toBeGreaterThan(500);
        expect(leaks, `routes a sandbox account could write through:\n${leaks.join('\n')}`).toEqual(
            []
        );
    });

    it.each(BETTER_AUTH_MUTATIONS)('refuses the Better Auth account mutation %s', async (path) => {
        // Act
        const response = await send({ method: 'POST', path, actor: 'sandbox' });
        const body = (await response.json()) as { error?: { code?: string } };

        // Assert
        expect(response.status).toBe(403);
        expect(body.error?.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
    });

    it('refuses a route added after the app was built (deny-by-default)', async () => {
        // Act
        const response = await send({ method: 'POST', path: PROBE_PATH, actor: 'sandbox' });
        const body = (await response.json()) as { error?: { code?: string } };

        // Assert
        expect(response.status).toBe(403);
        expect(body.error?.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
    });

    it('lets a sandbox actor read (safe methods pass)', async () => {
        // Act
        const response = await send({ method: 'GET', path: PROBE_PATH, actor: 'sandbox' });

        // Assert
        expect(response.status).toBe(200);
    });

    it('does not affect a regular account', async () => {
        // Act
        const response = await send({ method: 'POST', path: PROBE_PATH, actor: 'regular' });

        // Assert
        expect(response.status).toBe(200);
    });

    it('does not affect a guest', async () => {
        // Act
        const response = await send({ method: 'POST', path: PROBE_PATH, actor: 'guest' });

        // Assert
        expect(response.status).toBe(200);
    });

    it.each([
        'POST /api/v1/protected/conversations/initiate',
        'POST /api/v1/protected/accommodations/:accommodationId/reviews',
        'POST /api/v1/protected/host-trades/:slug/usages'
    ])('a regular account on %s is never answered with the sandbox code', async (route) => {
        // Arrange
        const [method, path] = route.split(' ') as [string, string];

        // Act
        const response = await send({ method, path: concretePath(path), actor: 'regular' });
        const body = (await response.json().catch(() => null)) as {
            error?: { code?: string };
        } | null;

        // Assert
        expect(body?.error?.code).not.toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
    });

    it('the decision ignores a trailing slash and the method case', () => {
        // Assert
        expect(isAllowedForSandboxActor({ method: 'post', path: '/api/auth/sign-out/' })).toBe(
            true
        );
        expect(isAllowedForSandboxActor({ method: 'POST', path: '/api/auth/sign-out/x' })).toBe(
            false
        );
        expect(isAllowedForSandboxActor({ method: 'PATCH', path: '/api/auth/sign-out' })).toBe(
            false
        );
    });
});
