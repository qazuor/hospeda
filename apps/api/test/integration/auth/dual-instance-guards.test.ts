/**
 * The guards behind separate web and admin sessions (HOS-2766 §9.2).
 *
 * - AC-6: with the SAME secret on both instances (a misconfiguration the env
 *   schema forbids, simulated here), a web token under the admin cookie name
 *   is refused with 401 `SESSION_SURFACE_MISMATCH` by the admin instance, the
 *   web row survives an admin sign-out, and `/api/v1/admin/*` answers 401.
 * - AC-9: banning closes everything, even with a live cookie cache, and a new
 *   login on either instance answers 403 `BANNED_USER`. D-10: a SUPER_ADMIN
 *   (holds `USER_BLOCK_PRIVILEGED`) may ban an ADMIN; the refusals of D-10 are
 *   in `test/integration/user/ban.test.ts`.
 *
 * Shares its harness with `dual-instance-sessions.test.ts`. Runs under
 * `vitest.config.integration.ts` (`pnpm test:integration`).
 */
import { AUTH_SURFACE_HEADER } from '@repo/config';
import { RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { SESSION_SURFACE_MISMATCH } from '../../../src/lib/auth-session-surface-guard';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    cookiePrefixOf,
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    Jar,
    originOf,
    rebuildAuthInstances,
    sessionRowsOf
} from './dual-instance.helpers';

let harness: DualInstanceHarness;
let app: ReturnType<typeof initApp>;
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    app = initApp();
    harness = createDualInstanceHarness({ app });
    await testDb.setup();
    rebuildAuthInstances({ useSecureCookies: false });
});

afterAll(async () => {
    rebuildAuthInstances({ useSecureCookies: false });
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

/** Reads an error code from a Better Auth or API error body. */
const errorCodeOf = async (response: Response): Promise<string | undefined> => {
    const body = (await response.json()) as { code?: string; error?: { code?: string } };
    return body.code ?? body.error?.code;
};

describe('AC-6: the admin refuses a web session even when both share a secret', () => {
    const originalAdminSecret = env.HOSPEDA_BETTER_AUTH_ADMIN_SECRET;

    beforeAll(() => {
        env.HOSPEDA_BETTER_AUTH_ADMIN_SECRET = env.HOSPEDA_BETTER_AUTH_SECRET;
        rebuildAuthInstances({ useSecureCookies: false });
    });

    afterAll(() => {
        env.HOSPEDA_BETTER_AUTH_ADMIN_SECRET = originalAdminSecret;
        rebuildAuthInstances({ useSecureCookies: false });
    });

    /** A web session of a SUPER_ADMIN, with its token renamed to the admin cookie. */
    const forgedAdminJar = async () => {
        const owner = await harness.createVerifiedUser({ label: 'same-secret' });
        await grantRole({ userId: owner.userId, role: RoleEnum.SUPER_ADMIN });
        const webJar = new Jar();
        await harness.signIn({ jar: webJar, surface: 'web', email: owner.email });
        const token = webJar.valueOf({ surface: 'web', suffix: 'session_token' });
        const data = webJar.valueOf({ surface: 'web', suffix: 'session_data' });
        if (!token || !data) throw new Error('web sign-in set no session cookies');
        const jar = new Jar();
        jar.set({ name: `${cookiePrefixOf({ surface: 'admin' })}.session_token`, value: token });
        jar.set({ name: `${cookiePrefixOf({ surface: 'admin' })}.session_data`, value: data });
        return { owner, jar };
    };

    it('answers 401 SESSION_SURFACE_MISMATCH on get-session', async () => {
        // Arrange
        const { jar } = await forgedAdminJar();

        // Act
        const result = await harness.getSession({ cookie: jar.header(), surface: 'admin' });

        // Assert
        expect(result.status).toBe(401);
        expect((result.body as { code?: string } | null)?.code).toBe(SESSION_SURFACE_MISMATCH);
    });

    it('answers 401 SESSION_SURFACE_MISMATCH on sign-out and leaves the web row alone', async () => {
        // Arrange
        const { owner, jar } = await forgedAdminJar();

        // Act
        const response = await harness.signOut({ jar, surface: 'admin' });

        // Assert
        expect(response.status).toBe(401);
        expect(await errorCodeOf(response)).toBe(SESSION_SURFACE_MISMATCH);
        expect(await sessionRowsOf({ userId: owner.userId, surface: 'web' })).toHaveLength(1);
    });

    it('answers 401 on /api/v1/admin/* with the forged cookie', async () => {
        // Arrange
        const { jar } = await forgedAdminJar();

        // Act
        const response = await harness.adminApi({ jar, path: '/api/v1/admin/users' });

        // Assert
        expect(response.status).toBe(401);
    });
});

describe('AC-9: banning closes every session of both apps', () => {
    it('revokes all rows, turns live cookies into guests and refuses new logins', async () => {
        // Arrange: a SUPER_ADMIN actor and a target signed in on both apps.
        const actor = await harness.createVerifiedUser({ label: 'ban-actor' });
        await grantRole({ userId: actor.userId, role: RoleEnum.SUPER_ADMIN });
        const actorJar = new Jar();
        await harness.signIn({ jar: actorJar, surface: 'admin', email: actor.email });
        const target = await harness.createVerifiedUser({ label: 'ban-target' });
        const targetJar = new Jar();
        await harness.signIn({ jar: targetJar, surface: 'web', email: target.email });
        await harness.signIn({ jar: targetJar, surface: 'admin', email: target.email });
        const rowsBefore = await sessionRowsOf({ userId: target.userId });
        expect(rowsBefore.map((row) => row.surface).sort()).toEqual(['admin', 'web']);
        // The cookie cache is live: both session_data cookies are present.
        expect(targetJar.valueOf({ surface: 'web', suffix: 'session_data' })).toBeDefined();
        expect(targetJar.valueOf({ surface: 'admin', suffix: 'session_data' })).toBeDefined();

        // Act
        const response = await harness.adminApi({
            jar: actorJar,
            path: `/api/v1/admin/users/${target.userId}/ban`,
            method: 'POST',
            body: { reason: 'AC-9' }
        });

        // Assert
        expect(response.status).toBe(200);
        const body = (await response.json()) as { data: { revokedSessionCount: number } };
        expect(body.data.revokedSessionCount).toBe(rowsBefore.length);
        expect(await sessionRowsOf({ userId: target.userId })).toHaveLength(0);
        expect(await harness.me({ jar: targetJar, surface: 'web' })).toEqual({
            isAuthenticated: false,
            actorId: null
        });
        expect(await harness.me({ jar: targetJar, surface: 'admin' })).toEqual({
            isAuthenticated: false,
            actorId: null
        });
        for (const surface of ['web', 'admin'] as const) {
            const login = await harness.signIn({ jar: new Jar(), surface, email: target.email });
            expect(login.status, surface).toBe(403);
            expect(await errorCodeOf(login), surface).toBe('BANNED_USER');
        }
        expect(await sessionRowsOf({ userId: target.userId })).toHaveLength(0);
    });

    it('D-10: a SUPER_ADMIN bans an ADMIN and closes both of its sessions', async () => {
        // Arrange
        const actor = await harness.createVerifiedUser({ label: 'ban-super' });
        await grantRole({ userId: actor.userId, role: RoleEnum.SUPER_ADMIN });
        const actorJar = new Jar();
        await harness.signIn({ jar: actorJar, surface: 'admin', email: actor.email });
        const target = await harness.createVerifiedUser({ label: 'ban-admin' });
        await grantRole({ userId: target.userId, role: RoleEnum.ADMIN });
        const targetJar = new Jar();
        await harness.signIn({ jar: targetJar, surface: 'web', email: target.email });
        await harness.signIn({ jar: targetJar, surface: 'admin', email: target.email });

        // Act
        const response = await harness.adminApi({
            jar: actorJar,
            path: `/api/v1/admin/users/${target.userId}/ban`,
            method: 'POST',
            body: { reason: 'D-10' }
        });

        // Assert
        expect(response.status).toBe(200);
        const body = (await response.json()) as { data: { revokedSessionCount: number } };
        expect(body.data.revokedSessionCount).toBe(2);
        expect(await sessionRowsOf({ userId: target.userId })).toHaveLength(0);
        expect((await harness.me({ jar: targetJar, surface: 'admin' })).isAuthenticated).toBe(
            false
        );
    });
});

describe('I-2: a request from the web origin cannot use the admin session', () => {
    const webOrigin = () => originOf({ surface: 'web' });

    /** A SUPER_ADMIN signed in on the admin app. */
    const signedInAdmin = async (label: string) => {
        const owner = await harness.createVerifiedUser({ label });
        await grantRole({ userId: owner.userId, role: RoleEnum.SUPER_ADMIN });
        const jar = new Jar();
        await harness.signIn({ jar, surface: 'admin', email: owner.email });
        return { owner, jar };
    };

    it('answers 401 on /api/v1/admin/* with a valid admin cookie and the web Origin', async () => {
        // Arrange
        const { jar } = await signedInAdmin('i2-admin-route');

        // Act
        const foreign = await harness.adminApi({
            jar,
            path: '/api/v1/admin/users',
            extraHeaders: { origin: webOrigin() }
        });
        const own = await harness.adminApi({ jar, path: '/api/v1/admin/users' });

        // Assert
        expect(foreign.status).toBe(401);
        expect(own.status).not.toBe(401);
    });

    it('answers 401 on the admin surface header with the web Origin', async () => {
        // Arrange
        const { jar } = await signedInAdmin('i2-header');

        // Act
        const foreign = await harness.adminApi({
            jar,
            path: '/api/v1/public/auth/me',
            extraHeaders: { origin: webOrigin(), [AUTH_SURFACE_HEADER]: 'admin' }
        });
        const body = (await foreign.json()) as { data?: { isAuthenticated?: boolean } };

        // Assert
        expect(body.data?.isAuthenticated).toBe(false);
    });

    it('refuses /api/admin-auth/get-session and sign-out from the web Origin and keeps the row', async () => {
        // Arrange
        const { owner, jar } = await signedInAdmin('i2-admin-auth');

        // Act
        const getSession = await harness.adminApi({
            jar,
            path: '/api/admin-auth/get-session',
            extraHeaders: { origin: webOrigin() }
        });
        const signOut = await harness.adminApi({
            jar,
            path: '/api/admin-auth/sign-out',
            method: 'POST',
            body: {},
            extraHeaders: { origin: webOrigin() }
        });

        // Assert
        expect(getSession.status).toBe(403);
        expect(signOut.status).toBe(403);
        expect(await sessionRowsOf({ userId: owner.userId, surface: 'admin' })).toHaveLength(1);
        const own = await harness.getSession({ cookie: jar.header(), surface: 'admin' });
        expect(own.status).toBe(200);
    });

    it('still answers the CORS preflight of the admin origin on both admin entry points', async () => {
        // Arrange
        const adminOrigin = originOf({ surface: 'admin' });

        for (const path of ['/api/admin-auth/get-session', '/api/v1/admin/users']) {
            // Act
            const response = await app.request(path, {
                method: 'OPTIONS',
                headers: {
                    origin: adminOrigin,
                    'access-control-request-method': 'GET',
                    'access-control-request-headers': AUTH_SURFACE_HEADER
                }
            });

            // Assert
            expect(response.status, path).toBeLessThan(300);
            expect(response.headers.get('access-control-allow-origin'), path).toBe(adminOrigin);
            expect(response.headers.get('access-control-allow-credentials'), path).toBe('true');
        }
    });
});
