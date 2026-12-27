/**
 * HOS-354 §6.3-§6.4: a stay must never become a lasting hold on the customer's account.
 * Real Better Auth, real cookies and real rows. Every case here was a finding of the
 * security review.
 */
import { AUTH_SURFACE_HEADER } from '@repo/config';
import {
    accountAccessSessions,
    accounts,
    and,
    eq,
    getDb,
    sessions,
    userPermission,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    Jar,
    originOf,
    rebuildAuthInstances
} from '../auth/dual-instance.helpers';

const EXIT = '/api/v1/public/auth/act-as/exit';
const REASON = 'Pidió ayuda con las fotos';
let app: ReturnType<typeof initApp>;
let harness: DualInstanceHarness;

// The test env file turns auth off; this suite needs the real Better Auth.
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    app = initApp();
    harness = createDualInstanceHarness({ app });
    await testDb.setup();
});
afterAll(async () => {
    rebuildAuthInstances({ useSecureCookies: false });
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

async function call(input: {
    readonly jar: Jar;
    readonly path: string;
    readonly method: string;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
}) {
    const { jar, path, method, body, headers } = input;
    const response = await app.request(path, {
        method,
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            cookie: jar.header(),
            ...(headers ?? { origin: originOf({ surface: 'web' }) })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    jar.absorb({ response });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

const actorOf = async (jar: Jar) =>
    (await call({ jar, path: '/api/v1/public/auth/me', method: 'GET' })).body.data;

const enter = (jar: Jar, email: string) =>
    call({
        jar,
        path: '/api/v1/protected/account-access/sessions',
        method: 'POST',
        body: { email, reason: REASON }
    });

/** A manager already inside a customer's account. */
async function inside() {
    const op = await harness.createVerifiedUser({ label: 'boss' });
    await grantRole({ userId: op.userId, role: RoleEnum.SUPER_ADMIN });
    const client = await harness.createVerifiedUser({ label: 'client' });
    const jar = new Jar();
    expect((await harness.signIn({ jar, surface: 'web', email: op.email })).status).toBe(200);
    expect((await enter(jar, client.email)).status).toBe(201);
    return { op, client, jar };
}

describe('a stay cannot take the account over', () => {
    it.each([
        'PUT',
        'PATCH'
    ])('%s on the profile never changes the email nor the identity fields', async (method) => {
        const { client, jar } = await inside();

        const response = await call({
            jar,
            path: `/api/v1/protected/users/${client.userId}`,
            method,
            body: { email: 'mine@example.com', slug: 'mine', firstName: 'Ana' }
        });

        expect(response.status).toBe(200);
        const [row] = await getDb().select().from(users).where(eq(users.id, client.userId));
        expect(row?.email).toBe(client.email);
        expect(row?.slug).not.toBe('mine');
        expect(row?.firstName).toBe('Ana');
    });

    it('the admin session of the operator does not set the password of the customer', async () => {
        const { op, client, jar } = await inside();
        expect((await harness.signIn({ jar, surface: 'admin', email: op.email })).status).toBe(200);
        // A customer who signed up with Google has no password yet.
        const credential = and(
            eq(accounts.userId, client.userId),
            eq(accounts.providerId, 'credential')
        );
        await getDb().delete(accounts).where(credential);

        const response = await call({
            jar,
            path: '/api/v1/protected/profile/set-password',
            method: 'POST',
            body: { password: 'Otra-clave-123!' },
            headers: { [AUTH_SURFACE_HEADER]: 'admin' }
        });

        expect(response.status).toBe(403);
        expect(await getDb().select().from(accounts).where(credential)).toEqual([]);
    });

    it.each([
        { newsletter: true },
        { aiQuestionsDigest: false },
        { publicProfileShowSocialNetworks: true }
    ])('refuses to answer a consent for the customer: %o', async (settings) => {
        const { client, jar } = await inside();

        const response = await call({
            jar,
            path: `/api/v1/protected/users/${client.userId}`,
            method: 'PATCH',
            body: { settings }
        });

        expect(response.status).toBe(403);
        expect(response.body.error.reason).toBe('ACT_AS_FORBIDDEN');
    });
});

describe('a stay ends with the session it came from', () => {
    it('closing the session of the operator ends the stay', async () => {
        const { op, client, jar } = await inside();
        expect((await actorOf(jar)).actor.id).toBe(client.userId);

        await getDb().delete(sessions).where(eq(sessions.userId, op.userId));

        expect((await actorOf(jar)).isAuthenticated).toBe(false);
        const [stay] = await getDb()
            .select()
            .from(accountAccessSessions)
            .where(eq(accountAccessSessions.actorUserId, op.userId));
        expect(stay?.endReason).toBe('REVOKED');
    });

    it('signing out after the stay expired leaves nothing to come back to', async () => {
        const { op, jar } = await inside();
        await getDb()
            .update(accountAccessSessions)
            .set({ expiresAt: new Date(Date.now() - 1000) })
            .where(eq(accountAccessSessions.actorUserId, op.userId));
        expect((await actorOf(jar)).isAuthenticated).toBe(false);
        const kept = jar.header();

        expect((await harness.signOut({ jar, surface: 'web' })).status).toBe(200);

        // Not even with a copy of the cookies from before.
        const thief = new Jar();
        for (const pair of kept.split('; ')) {
            const at = pair.indexOf('=');
            thief.set({ name: pair.slice(0, at), value: pair.slice(at + 1) });
        }
        const exit = await call({ jar: thief, path: EXIT, method: 'POST', body: {} });
        expect(exit.body.data).toEqual({ restored: false });
        expect((await actorOf(thief)).isAuthenticated).toBe(false);
    });

    it('an ordinary sign-out still clears the session cookie', async () => {
        const someone = await harness.createVerifiedUser({ label: 'plain' });
        const jar = new Jar();
        await harness.signIn({ jar, surface: 'web', email: someone.email });

        const response = await harness.signOut({ jar, surface: 'web' });

        expect(response.status).toBe(200);
        expect(jar.valueOf({ surface: 'web', suffix: 'session_token' })).toBeUndefined();
        expect((await actorOf(jar)).isAuthenticated).toBe(false);
    });
});

describe('operators are out of reach of each other', () => {
    it('answers 404 even with a grant', async () => {
        const boss = await harness.createVerifiedUser({ label: 'boss' });
        const op = await harness.createVerifiedUser({ label: 'op' });
        const other = await harness.createVerifiedUser({ label: 'other' });
        await grantRole({ userId: boss.userId, role: RoleEnum.SUPER_ADMIN });
        const permission = PermissionEnum.ACCOUNT_ACT_AS;
        await getDb()
            .insert(userPermission)
            .values([
                { userId: op.userId, permission },
                { userId: other.userId, permission }
            ]);
        const bossJar = new Jar();
        const jar = new Jar();
        await harness.signIn({ jar: bossJar, surface: 'web', email: boss.email });
        await harness.signIn({ jar, surface: 'web', email: op.email });
        await call({
            jar: bossJar,
            path: '/api/v1/protected/account-access/grants',
            method: 'POST',
            body: { operatorEmail: op.email, accountEmail: other.email, reason: REASON }
        });

        expect((await enter(jar, other.email)).status).toBe(404);
    });
});
