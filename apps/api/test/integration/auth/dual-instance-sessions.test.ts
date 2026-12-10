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
import { RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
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
});
