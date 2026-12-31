/**
 * HOS-4419 (AC-F5-5.1): changing the password keeps the session that changed it and
 * closes every other one of the account, of the web and of the panel, through the real
 * Better Auth instances and a real PostgreSQL.
 */
import { randomUUID } from 'node:crypto';
import { AUTH_SURFACE_HEADER, type AuthSurface } from '@repo/config';
import { accounts, eq, sessions } from '@repo/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    Jar,
    originOf,
    rebuildAuthInstances,
    sessionRowsOf,
    TEST_PASSWORD
} from './dual-instance.helpers';

const { failure } = vi.hoisted(() => ({ failure: { closing: false } }));

// The real service, with a switch to make the closing fail after the password was saved.
vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        revokeUserSessions: async (input: Parameters<typeof actual.revokeUserSessions>[0]) => {
            if (failure.closing) throw new Error('closing the sessions failed');
            return actual.revokeUserSessions(input);
        }
    };
});

const PATH = '/api/v1/protected/auth/change-password';
const NEW_PASSWORD = `Pw-${randomUUID()}-Bb2!`;

let app: AppOpenAPI;
let harness: ReturnType<typeof createDualInstanceHarness>;
const originalDisableAuth = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    app = initApp();
    harness = createDualInstanceHarness({ app });
    await testDb.setup();
    rebuildAuthInstances({ useSecureCookies: false });
});

afterAll(async () => {
    await testDb.teardown();
    if (originalDisableAuth === undefined) delete process.env.HOSPEDA_DISABLE_AUTH;
    else process.env.HOSPEDA_DISABLE_AUTH = originalDisableAuth;
});

const changePassword = async (input: {
    readonly jar: Jar;
    readonly surface: AuthSurface;
    readonly currentPassword?: string;
}) => {
    const response = await app.request(PATH, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            origin: originOf({ surface: input.surface }),
            cookie: input.jar.header(),
            ...(input.surface === 'admin' ? { [AUTH_SURFACE_HEADER]: 'admin' } : {})
        },
        body: JSON.stringify({
            currentPassword: input.currentPassword ?? TEST_PASSWORD,
            newPassword: NEW_PASSWORD
        })
    });
    return {
        status: response.status,
        body: (await response.json()) as { readonly data?: Record<string, unknown> }
    };
};

/** Signs in on a fresh browser and uses the session, so whatever is cached is cached. */
const openSession = async (input: { readonly surface: AuthSurface; readonly email: string }) => {
    const jar = new Jar();
    expect((await harness.signIn({ jar, ...input })).status).toBe(200);
    expect((await harness.me({ jar, surface: input.surface })).isAuthenticated).toBe(true);
    return jar;
};

/** Forgets the short-lived copy of the session, as the browser does after 5 minutes. */
const expireSessionCache = ({ jar }: { readonly jar: Jar }) =>
    jar.drop({ surface: 'web', suffix: 'session_data' });

const passwordHashOf = async ({ userId }: { readonly userId: string }) => {
    const [row] = await testDb
        .getDb()
        .select({ password: accounts.password })
        .from(accounts)
        .where(eq(accounts.userId, userId));
    return row?.password;
};

describe('POST /protected/auth/change-password: the other sessions (HOS-4419)', () => {
    let email: string;
    let userId: string;
    let web: Jar;
    let otherWeb: Jar;
    let panel: Jar;

    beforeEach(async () => {
        failure.closing = false;
        ({ email, userId } = await harness.createVerifiedUser({ label: 'change-password' }));
        // Signing up may leave a session of its own: start from none.
        await testDb.getDb().delete(sessions).where(eq(sessions.userId, userId));
        web = await openSession({ surface: 'web', email });
        otherWeb = await openSession({ surface: 'web', email });
        panel = await openSession({ surface: 'admin', email });
        expect(await sessionRowsOf({ userId })).toHaveLength(3);
    });

    it('changed on the web: keeps that session and closes the other web one and the panel one', async () => {
        const [current] = await sessionRowsOf({ userId });
        // An expired row is removed with the others and must not be counted (HOS-4422).
        await testDb
            .getDb()
            .insert(sessions)
            .values({
                id: randomUUID(),
                token: randomUUID(),
                userId,
                expiresAt: new Date(Date.now() - 60_000)
            });
        const bystander = await harness.createVerifiedUser({ label: 'bystander' });
        const bystanderJar = await openSession({ surface: 'web', email: bystander.email });

        const answer = await changePassword({ jar: web, surface: 'web' });

        expect(answer.status).toBe(200);
        expect(answer.body.data).toEqual({
            success: true,
            message: 'Password changed successfully',
            otherSessionsClosed: 2
        });
        expect(await sessionRowsOf({ userId })).toEqual([current]);
        // The panel has no cache: the very next request is already anonymous.
        expect((await harness.me({ jar: panel, surface: 'admin' })).isAuthenticated).toBe(false);
        const adminCall = await harness.adminApi({ jar: panel, path: '/api/v1/admin/users' });
        expect(adminCall.status).toBe(401);
        for (const jar of [web, otherWeb, bystanderJar]) expireSessionCache({ jar });
        expect((await harness.me({ jar: otherWeb, surface: 'web' })).isAuthenticated).toBe(false);
        expect((await harness.me({ jar: web, surface: 'web' })).isAuthenticated).toBe(true);
        expect((await harness.me({ jar: bystanderJar, surface: 'web' })).isAuthenticated).toBe(
            true
        );
    });

    it('changed on the panel: keeps that session and closes both web ones', async () => {
        const [current] = await sessionRowsOf({ userId, surface: 'admin' });

        const answer = await changePassword({ jar: panel, surface: 'admin' });

        expect(answer.status).toBe(200);
        expect(answer.body.data?.otherSessionsClosed).toBe(2);
        expect(await sessionRowsOf({ userId })).toEqual([current]);
        expect((await harness.me({ jar: panel, surface: 'admin' })).isAuthenticated).toBe(true);
        for (const jar of [web, otherWeb]) {
            expireSessionCache({ jar });
            expect((await harness.me({ jar, surface: 'web' })).isAuthenticated).toBe(false);
        }
    });

    it('undoes the password change when closing the sessions fails', async () => {
        const before = await passwordHashOf({ userId });
        failure.closing = true;

        const answer = await changePassword({ jar: web, surface: 'web' });

        expect(answer.status).toBe(500);
        expect(await passwordHashOf({ userId })).toBe(before);
        expect(await sessionRowsOf({ userId })).toHaveLength(3);
    });

    it('closes nothing when the current password is wrong', async () => {
        const answer = await changePassword({
            jar: web,
            surface: 'web',
            currentPassword: 'not-the-password'
        });

        expect(answer.status).toBe(400);
        expect(await sessionRowsOf({ userId })).toHaveLength(3);
    });

    it('answers 401 without a session and changes nothing', async () => {
        const before = await passwordHashOf({ userId });

        const answer = await changePassword({ jar: new Jar(), surface: 'web' });

        expect(answer.status).toBe(401);
        expect(await passwordHashOf({ userId })).toBe(before);
        expect(await sessionRowsOf({ userId })).toHaveLength(3);
    });
});
