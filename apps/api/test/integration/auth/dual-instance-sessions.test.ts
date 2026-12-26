/**
 * Separate web and admin sessions, end to end (HOS-2766 §9.2).
 *
 * Covers AC-1 (two accounts at once), AC-2 (isolated sign-out), AC-3 (a web
 * session never reaches the admin), AC-5 (session cap per surface), AC-7
 * (cross acceptance with different secrets), AC-11 (rate-limit isolation)
 * and AC-12 (a pre-deploy web cookie gives no admin session). AC-6 and AC-9
 * live in `dual-instance-guards.test.ts`.
 *
 * Mold: `banned-user-signin.test.ts` (real Better Auth, real `@repo/db`).
 * Every case runs with `useSecureCookies` off and on (`describe.each`), as
 * the spike did: on, Better Auth names the cookies `__Secure-<prefix>.*`.
 *
 * Runs under `vitest.config.integration.ts` (`pnpm test:integration`).
 */
import { AUTH_SURFACE_HEADER } from '@repo/config';
import { eq, sessions } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { getAuth } from '../../../src/lib/auth';
import { buildAdminAuth, getAdminAuth } from '../../../src/lib/auth-admin';
import { MAX_SESSIONS_PER_USER } from '../../../src/lib/auth-session-hooks';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    cookiePrefixOf,
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    isCookieOf,
    Jar,
    rebuildAuthInstances,
    sessionRowsOf,
    setCookieNamesOf
} from './dual-instance.helpers';

let harness: DualInstanceHarness;

// `.env.test` sets HOSPEDA_DISABLE_AUTH=true; this suite needs the real Better
// Auth branch. Restored in `afterAll` (files may share one fork).
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    harness = createDualInstanceHarness({ app: initApp() });
    await testDb.setup();
});

afterAll(async () => {
    rebuildAuthInstances({ useSecureCookies: false });
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

describe.each([
    { useSecureCookies: false },
    { useSecureCookies: true }
])('dual instance sessions (useSecureCookies: $useSecureCookies)', ({ useSecureCookies }) => {
    beforeAll(() => {
        rebuildAuthInstances({ useSecureCookies });
    });

    /** A browser with a web session of A and an admin session of SUPER_ADMIN B. */
    const twoAccountsBrowser = async () => {
        const alice = await harness.createVerifiedUser({ label: 'alice' });
        const bob = await harness.createVerifiedUser({ label: 'bob' });
        await grantRole({ userId: bob.userId, role: RoleEnum.SUPER_ADMIN });
        const jar = new Jar();
        expect((await harness.signIn({ jar, surface: 'web', email: alice.email })).status).toBe(
            200
        );
        expect((await harness.signIn({ jar, surface: 'admin', email: bob.email })).status).toBe(
            200
        );
        return { alice, bob, jar };
    };

    it('uses the __Secure- cookie names exactly when useSecureCookies is on', async () => {
        // Arrange / Act
        const { jar } = await twoAccountsBrowser();

        // Assert
        const tokens = jar.names().filter((name) => name.endsWith('.session_token'));
        expect(tokens).toHaveLength(2);
        for (const name of tokens) {
            expect(name.startsWith('__Secure-')).toBe(useSecureCookies);
        }
    });

    it('AC-1: the web sees A and the admin sees B across alternating requests', async () => {
        // Arrange
        const { alice, bob, jar } = await twoAccountsBrowser();

        // Act / Assert
        for (let round = 0; round < 3; round++) {
            expect(await harness.me({ jar, surface: 'web' })).toEqual({
                isAuthenticated: true,
                actorId: alice.userId
            });
            expect(await harness.me({ jar, surface: 'admin' })).toEqual({
                isAuthenticated: true,
                actorId: bob.userId
            });
        }
    });

    it('AC-2: the web sign-out clears only web cookies and the admin keeps B, also from the DB', async () => {
        // Arrange
        const { alice, bob, jar } = await twoAccountsBrowser();

        // Act
        const response = await harness.signOut({ jar, surface: 'web' });

        // Assert
        expect(response.status).toBe(200);
        const names = setCookieNamesOf({ response });
        expect(names.length).toBeGreaterThan(0);
        expect(names.every((name) => isCookieOf({ name, surface: 'web' }))).toBe(true);
        expect(await harness.me({ jar, surface: 'web' })).toEqual({
            isAuthenticated: false,
            actorId: null
        });
        jar.drop({ surface: 'admin', suffix: 'session_data' }); // no cookie cache: read the row
        expect(await harness.me({ jar, surface: 'admin' })).toEqual({
            isAuthenticated: true,
            actorId: bob.userId
        });
        expect(await sessionRowsOf({ userId: alice.userId })).toHaveLength(0);
        expect(await sessionRowsOf({ userId: bob.userId, surface: 'admin' })).toHaveLength(1);
    });

    it('AC-2: the admin sign-out clears only admin cookies and the web keeps A, also from the DB', async () => {
        // Arrange
        const { alice, bob, jar } = await twoAccountsBrowser();

        // Act
        const response = await harness.signOut({ jar, surface: 'admin' });

        // Assert
        expect(response.status).toBe(200);
        const names = setCookieNamesOf({ response });
        expect(names.length).toBeGreaterThan(0);
        expect(names.every((name) => isCookieOf({ name, surface: 'admin' }))).toBe(true);
        expect((await harness.me({ jar, surface: 'admin' })).isAuthenticated).toBe(false);
        jar.drop({ surface: 'web', suffix: 'session_data' });
        expect(await harness.me({ jar, surface: 'web' })).toEqual({
            isAuthenticated: true,
            actorId: alice.userId
        });
        expect(await sessionRowsOf({ userId: bob.userId })).toHaveLength(0);
        expect(await sessionRowsOf({ userId: alice.userId, surface: 'web' })).toHaveLength(1);
    });

    it('AC-3 / AC-12: a web session of a SUPER_ADMIN never reaches the admin', async () => {
        // Arrange: only a web session (also the state of a pre-deploy shared cookie).
        const owner = await harness.createVerifiedUser({ label: 'web-super' });
        await grantRole({ userId: owner.userId, role: RoleEnum.SUPER_ADMIN });
        const jar = new Jar();
        await harness.signIn({ jar, surface: 'web', email: owner.email });

        // Act
        const plain = await harness.adminApi({ jar, path: '/api/v1/admin/users' });
        const withWebHeader = await harness.adminApi({
            jar,
            path: '/api/v1/admin/users',
            extraHeaders: { [AUTH_SURFACE_HEADER]: 'web' }
        });
        const adminSession = await harness.getSession({ cookie: jar.header(), surface: 'admin' });

        // Assert
        expect(plain.status).toBe(401);
        expect(withWebHeader.status).toBe(401);
        expect(adminSession.body).toBeNull();
        // AC-12: the web session itself keeps working.
        expect(await harness.me({ jar, surface: 'web' })).toEqual({
            isAuthenticated: true,
            actorId: owner.userId
        });
        expect(await harness.me({ jar, surface: 'admin' })).toEqual({
            isAuthenticated: false,
            actorId: null
        });
    });

    it('AC-7: a web token renamed to the admin cookie gives no admin session (token, data, both)', async () => {
        // Arrange
        const owner = await harness.createVerifiedUser({ label: 'cross' });
        const webJar = new Jar();
        await harness.signIn({ jar: webJar, surface: 'web', email: owner.email });
        const token = webJar.valueOf({ surface: 'web', suffix: 'session_token' });
        const data = webJar.valueOf({ surface: 'web', suffix: 'session_data' });
        expect(token).toBeDefined();
        expect(data).toBeDefined();
        const secure = useSecureCookies ? '__Secure-' : '';
        const adminName = (suffix: string) =>
            `${secure}${cookiePrefixOf({ surface: 'admin' })}.${suffix}`;
        const variants = {
            tokenOnly: `${adminName('session_token')}=${token}`,
            dataOnly: `${adminName('session_data')}=${data}`,
            both: `${adminName('session_token')}=${token}; ${adminName('session_data')}=${data}`
        };

        // Act / Assert
        for (const [variant, cookie] of Object.entries(variants)) {
            const result = await harness.getSession({ cookie, surface: 'admin' });
            expect(result.body, variant).toBeNull();
        }
    });

    it('HOS-4417: a deleted admin session answers 401 on the very next request', async () => {
        // Arrange
        const staff = await harness.createVerifiedUser({ label: 'revoked' });
        await grantRole({ userId: staff.userId, role: RoleEnum.SUPER_ADMIN });
        const jar = new Jar();
        await harness.signIn({ jar, surface: 'admin', email: staff.email });
        const before = await harness.adminApi({ jar, path: '/api/v1/admin/users' });

        // Act
        await testDb.getDb().delete(sessions).where(eq(sessions.userId, staff.userId));
        const after = await harness.adminApi({ jar, path: '/api/v1/admin/users' });

        // Assert
        expect(before.status).toBe(200);
        expect(after.status).toBe(401);
    });

    it('AC-5: the cap evicts the oldest session of the same surface only', async () => {
        // Arrange: 10 web + 1 admin.
        const owner = await harness.createVerifiedUser({ label: 'cap' });
        for (let i = 0; i < MAX_SESSIONS_PER_USER; i++) {
            await harness.signIn({ jar: new Jar(), surface: 'web', email: owner.email });
        }
        await harness.signIn({ jar: new Jar(), surface: 'admin', email: owner.email });
        const firstWeb = (await sessionRowsOf({ userId: owner.userId, surface: 'web' }))[0];
        const [onlyAdmin] = await sessionRowsOf({ userId: owner.userId, surface: 'admin' });

        // Act: one more web session.
        await harness.signIn({ jar: new Jar(), surface: 'web', email: owner.email });

        // Assert
        const web = await sessionRowsOf({ userId: owner.userId, surface: 'web' });
        const admin = await sessionRowsOf({ userId: owner.userId, surface: 'admin' });
        expect(web).toHaveLength(MAX_SESSIONS_PER_USER);
        expect(web.map((row) => row.id)).not.toContain(firstWeb?.id);
        expect(admin.map((row) => row.id)).toEqual([onlyAdmin?.id]);

        // Act: fill the admin surface up to the cap, then open one more.
        for (let i = 1; i < MAX_SESSIONS_PER_USER; i++) {
            await harness.signIn({ jar: new Jar(), surface: 'admin', email: owner.email });
        }
        const webBefore = (await sessionRowsOf({ userId: owner.userId, surface: 'web' })).map(
            (row) => row.id
        );
        await harness.signIn({ jar: new Jar(), surface: 'admin', email: owner.email });

        // Assert: the oldest admin row left, no web row did.
        const adminAfter = await sessionRowsOf({ userId: owner.userId, surface: 'admin' });
        expect(adminAfter).toHaveLength(MAX_SESSIONS_PER_USER);
        expect(adminAfter.map((row) => row.id)).not.toContain(onlyAdmin?.id);
        expect(
            (await sessionRowsOf({ userId: owner.userId, surface: 'web' })).map((row) => row.id)
        ).toEqual(webBefore);
    });
});

describe('AC-11: the Better Auth rate limit of each instance is its own', () => {
    /** Turns one instance's limiter on for the duration of `run`. */
    const withLimiters = async (run: () => Promise<void>) => {
        const contexts = [await getAuth().$context, await getAdminAuth().$context];
        const previous = contexts.map((context) => context.rateLimit.enabled);
        try {
            for (const context of contexts) context.rateLimit.enabled = true;
            await run();
        } finally {
            contexts.forEach((context, index) => {
                context.rateLimit.enabled = previous[index] ?? false;
            });
        }
    };

    /** A failed sign-in with an unknown account (no lockout bucket is shared). */
    const failedSignIn = (surface: 'web' | 'admin') =>
        harness.signIn({
            jar: new Jar(),
            surface,
            email: `nobody-${surface}-${Date.now()}-${Math.random()}@example.com`,
            password: 'wrong-password-1A!'
        });

    beforeAll(() => {
        rebuildAuthInstances({ useSecureCookies: false });
    });

    it('builds the admin instance with the limiter forced on and an isolated store', async () => {
        // Act
        const context = await buildAdminAuth({ rateLimitEnabled: true }).$context;

        // Assert
        expect(context.rateLimit.enabled).toBe(true);
        expect(context.options.rateLimit?.customStorage).toBeDefined();
    });

    it('exhausting /sign-in/email on the web does not throttle the admin', async () => {
        await withLimiters(async () => {
            // Arrange: the special /sign-in rule allows 3 per 10 s.
            const webStatuses: number[] = [];
            for (let i = 0; i < 4; i++) webStatuses.push((await failedSignIn('web')).status);

            // Act
            const admin = await failedSignIn('admin');

            // Assert
            expect(webStatuses.at(-1)).toBe(429);
            expect(admin.status).not.toBe(429);
        });
    });

    it('exhausting /sign-in/email on the admin does not throttle the web', async () => {
        // A fresh web instance: its default store is a module-level Map, so the
        // previous case's web bucket would still be full for 10 s.
        rebuildAuthInstances({ useSecureCookies: false });
        await new Promise((resolve) => setTimeout(resolve, 10_500));
        await withLimiters(async () => {
            // Arrange
            const adminStatuses: number[] = [];
            for (let i = 0; i < 4; i++) adminStatuses.push((await failedSignIn('admin')).status);

            // Act
            const web = await failedSignIn('web');

            // Assert
            expect(adminStatuses.at(-1)).toBe(429);
            expect(web.status).not.toBe(429);
        });
    }, 30_000);
});
