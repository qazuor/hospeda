/**
 * HOS-354 §6.1-§6.3 end to end: real Better Auth, real cookies and real rows
 * (AC-1 to AC-4, AC-6 to AC-11, AC-16, AC-22).
 */
import {
    accountAccessGrants,
    accountAccessSessions,
    and,
    emailOutbox,
    eq,
    getDb,
    sessions,
    userPermission,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { MAX_SESSIONS_PER_USER } from '../../../src/lib/auth-session-hooks';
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

const BASE = '/api/v1/protected/account-access';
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

interface Person {
    readonly email: string;
    readonly userId: string;
    readonly jar: Jar;
}

async function call(
    jar: Jar,
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
    body?: unknown
) {
    const response = await app.request(path, {
        method,
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            origin: originOf({ surface: 'web' }),
            cookie: jar.header()
        },
        ...(method === 'POST' || method === 'PATCH' ? { body: JSON.stringify(body ?? {}) } : {})
    });
    jar.absorb({ response });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    return { status: response.status, body: json, data: json?.data, error: json?.error };
}

const allow = (userId: string, ...permissions: PermissionEnum[]) =>
    getDb()
        .insert(userPermission)
        .values(permissions.map((permission) => ({ userId, permission })));

async function person(label: string): Promise<Person> {
    const user = await harness.createVerifiedUser({ label });
    const jar = new Jar();
    expect((await harness.signIn({ jar, surface: 'web', email: user.email })).status).toBe(200);
    return { ...user, jar };
}
async function operator() {
    const someone = await person('operator');
    await allow(someone.userId, PermissionEnum.ACCOUNT_ACT_AS);
    return someone;
}
async function manager() {
    const someone = await person('manager');
    await grantRole({ userId: someone.userId, role: RoleEnum.SUPER_ADMIN });
    return someone;
}
const customer = () => harness.createVerifiedUser({ label: 'customer' });

const enter = (who: Person, email: string) =>
    call(who.jar, `${BASE}/sessions`, 'POST', { email, reason: REASON });
const assign = (who: Person, operatorEmail: string, accountEmail: string, expiresInDays?: number) =>
    call(who.jar, `${BASE}/grants`, 'POST', {
        operatorEmail,
        accountEmail,
        reason: REASON,
        ...(expiresInDays ? { expiresInDays } : {})
    });
const me = async (jar: Jar) => (await call(jar, '/api/v1/public/auth/me')).data;

/** An operator already inside a customer's account they were assigned. */
async function inside() {
    const [boss, op, client] = [await manager(), await operator(), await customer()];
    const grant = await assign(boss, op.email, client.email);
    expect(grant.status).toBe(201);
    const entered = await enter(op, client.email);
    expect(entered.status).toBe(201);
    return { boss, op, client, grantId: grant.data.id as string };
}

describe.each([
    { useSecureCookies: false },
    { useSecureCookies: true }
])('act as another account (useSecureCookies: $useSecureCookies)', ({ useSecureCookies }) => {
    beforeAll(() => rebuildAuthInstances({ useSecureCookies }));

    it('AC-2, AC-9: an operator without staff roles enters, and leaving restores their session', async () => {
        const { op, client } = await inside();

        const during = await me(op.jar);
        expect(during.actor.id).toBe(client.userId);
        expect(during.actingAs).toMatchObject({ email: client.email });
        const exit = await call(op.jar, EXIT, 'POST');
        const after = await me(op.jar);

        expect(exit.data).toEqual({ restored: true });
        expect(after.actor.id).toBe(op.userId);
        expect(after.actingAs).toBeNull();
        const left = await getDb()
            .select()
            .from(sessions)
            .where(and(eq(sessions.userId, client.userId), eq(sessions.impersonatedBy, op.userId)));
        expect(left).toEqual([]);
        const [stay] = await getDb()
            .select()
            .from(accountAccessSessions)
            .where(eq(accountAccessSessions.subjectUserId, client.userId));
        expect(stay).toMatchObject({ endReason: 'EXIT', actorUserId: op.userId, reason: REASON });
    });

    it('signing out inside the account only leaves it', async () => {
        const { op } = await inside();

        const out = await call(op.jar, '/api/auth/sign-out', 'POST');

        expect(out.status).toBe(200);
        expect((await me(op.jar)).actor.id).toBe(op.userId);
    });

    it('AC-7: revoking the access cuts the stay on the next request, cookie cache or not', async () => {
        const { boss, op, grantId } = await inside();
        expect((await me(op.jar)).isAuthenticated).toBe(true);

        const revoked = await call(boss.jar, `${BASE}/grants/${grantId}`, 'DELETE');
        const own = new Jar();
        for (const pair of op.jar.header().split('; ')) {
            const cut = pair.indexOf('=');
            own.set({ name: pair.slice(0, cut), value: pair.slice(cut + 1) });
        }
        const session = await call(own, '/api/auth/get-session');
        const next = await me(op.jar);

        expect(revoked.status).toBe(200);
        expect(session.body).toBeNull();
        expect(next.isAuthenticated).toBe(false);
        expect(next.canReturnToOwnAccount).toBe(true);
        expect((await call(op.jar, EXIT, 'POST')).data).toEqual({ restored: true });
        expect((await me(op.jar)).actor.id).toBe(op.userId);
    });

    it('AC-7: losing the permission cuts the stay too', async () => {
        const { op } = await inside();

        await getDb().delete(userPermission).where(eq(userPermission.userId, op.userId));

        expect((await me(op.jar)).isAuthenticated).toBe(false);
    });

    it('AC-8: the stay ends at its hour even if the session row was extended', async () => {
        const { op, client } = await inside();
        const [stay] = await getDb()
            .select()
            .from(accountAccessSessions)
            .where(eq(accountAccessSessions.subjectUserId, client.userId));
        const minutes = ((stay?.expiresAt.getTime() ?? 0) - (stay?.startedAt.getTime() ?? 0)) / 6e4;
        const past = new Date(Date.now() - 1000);
        await getDb()
            .update(accountAccessSessions)
            .set({ startedAt: new Date(past.getTime() - 36e5), expiresAt: past })
            .where(eq(accountAccessSessions.subjectUserId, client.userId));

        const next = await me(op.jar);

        expect(minutes).toBe(60);
        expect(next.isAuthenticated).toBe(false);
        const [closed] = await getDb()
            .select()
            .from(accountAccessSessions)
            .where(eq(accountAccessSessions.subjectUserId, client.userId));
        expect(closed?.endReason).toBe('EXPIRED');
    });

    it('AC-11, AC-16: no second stay from inside, and Better Auth only answers who I am', async () => {
        const { op, client } = await inside();
        const other = await customer();

        expect((await enter(op, other.email)).error.reason).toBe('ACT_AS_FORBIDDEN');
        for (const [path, body] of [
            ['change-password', { currentPassword: 'x', newPassword: 'y' }],
            ['change-email', { newEmail: 'nuevo@example.com' }],
            ['update-user', { name: 'Otro' }],
            ['revoke-sessions', {}],
            ['delete-user', {}]
        ] as const) {
            expect((await call(op.jar, `/api/auth/${path}`, 'POST', body)).status, path).toBe(403);
        }
        expect((await call(op.jar, '/api/auth/list-sessions')).status).toBe(403);
        const session = await call(op.jar, '/api/auth/get-session');
        expect(session.body.user.id).toBe(client.userId);
        const [row] = await getDb().select().from(users).where(eq(users.id, client.userId));
        expect(row).toMatchObject({ email: client.email, displayName: row?.displayName });
    });

    it('AC-10: entering evicts none of the customer sessions, and they do not see it listed', async () => {
        const [boss, client] = [await manager(), await customer()];
        const own = new Jar();
        for (let index = 0; index < MAX_SESSIONS_PER_USER; index++) {
            const jar = index === 0 ? own : new Jar();
            await harness.signIn({ jar, surface: 'web', email: client.email });
        }
        const idsOf = async () =>
            (
                await getDb()
                    .select({ id: sessions.id, by: sessions.impersonatedBy })
                    .from(sessions)
                    .where(eq(sessions.userId, client.userId))
            )
                .filter(({ by }) => !by)
                .map(({ id }) => id)
                .sort();
        const before = await idsOf();

        expect((await enter(boss, client.email)).status).toBe(201);

        expect(before).toHaveLength(MAX_SESSIONS_PER_USER);
        expect(await idsOf()).toEqual(before);
        const listed = await call(own, '/api/auth/list-sessions');
        expect(listed.body).toHaveLength(MAX_SESSIONS_PER_USER);
        expect(JSON.stringify(listed.body)).not.toContain(boss.userId);
    });
});

describe('who may enter', () => {
    beforeAll(() => rebuildAuthInstances({ useSecureCookies: false }));

    it('AC-1: without an access, an existing and an unknown account answer the same', async () => {
        const [op, client] = [await operator(), await customer()];

        const existing = await enter(op, client.email);
        const unknown = await enter(op, 'nadie-con-este-mail@example.com');

        expect(existing.status).toBe(404);
        expect(unknown.status).toBe(404);
        expect(existing.error).toEqual(unknown.error);
        expect((await me(op.jar)).actor.id).toBe(op.userId);
    });

    it('answers 403 without the permission and 401 without a session', async () => {
        const [someone, client] = [await person('plain'), await customer()];

        expect((await enter(someone, client.email)).status).toBe(403);
        expect((await call(someone.jar, `${BASE}/requests`)).status).toBe(403);
        expect((await enter({ ...someone, jar: new Jar() }, client.email)).status).toBe(401);
    });

    it('AC-3: a manager enters any live account, staff included, but not their own', async () => {
        const [boss, other, client] = [await manager(), await manager(), await customer()];

        expect((await enter(boss, boss.email)).status).toBe(404);
        expect((await enter(boss, client.email)).status).toBe(201);
        await call(boss.jar, EXIT, 'POST');
        expect((await enter(boss, other.email)).status).toBe(201);
        await call(boss.jar, EXIT, 'POST');
        await getDb()
            .update(users)
            .set({ deletedAt: new Date() })
            .where(eq(users.id, client.userId));
        expect((await enter(boss, client.email)).status).toBe(404);
    });

    it('AC-4: an account that becomes staff during the stay is out of reach', async () => {
        const { boss, op, client } = await inside();

        // Panel access grants are effective only for eligible staff roles.
        await grantRole({ userId: client.userId, role: RoleEnum.ADMIN });
        await allow(client.userId, PermissionEnum.ACCESS_PANEL_ADMIN);

        expect((await me(op.jar)).isAuthenticated).toBe(false);
        await call(op.jar, EXIT, 'POST');
        expect((await enter(op, client.email)).status).toBe(404);
        const again = await assign(boss, op.email, client.email);
        expect(again.status).toBe(409);
        expect(again.error.reason).toBe('ACCOUNT_IS_STAFF');
    });

    it("another operator's access is worth nothing", async () => {
        const { grantId } = await inside();
        const intruder = await operator();

        const stolen = await call(intruder.jar, `${BASE}/sessions`, 'POST', {
            grantId,
            reason: REASON
        });

        expect(stolen.status).toBe(404);
    });
});

describe('requests, decisions and history', () => {
    beforeAll(() => rebuildAuthInstances({ useSecureCookies: false }));

    it('AC-6: a request answers the same for any email, and the approval opens the door', async () => {
        const [boss, op, client] = [await manager(), await operator(), await customer()];
        const ask = (email: string) =>
            call(op.jar, `${BASE}/requests`, 'POST', { email, reason: REASON });
        const ghost = `ghost-${client.userId}@example.com`;

        const [real, unknown, repeated] = [
            await ask(client.email),
            await ask(ghost),
            await ask(client.email)
        ];
        const mine = (await call(op.jar, `${BASE}/mine`)).data.items;
        const pending = (await call(boss.jar, `${BASE}/requests?status=PENDING&pageSize=100`)).data
            .items as { id: string; accountEmail: string; accountExists: boolean }[];

        for (const answer of [real, unknown, repeated]) {
            expect(answer.status).toBe(200);
            expect(answer.data).toEqual({ sent: true });
        }
        expect(mine).toHaveLength(2);
        for (const item of mine) {
            expect(item).toMatchObject({ status: 'PENDING', canEnter: false, name: null });
        }
        const asked = pending.find(({ accountEmail }) => accountEmail === client.email);
        const missing = pending.find(({ accountEmail }) => accountEmail === ghost);
        expect(asked?.accountExists).toBe(true);
        expect(missing?.accountExists).toBe(false);
        const refused = await call(boss.jar, `${BASE}/requests/${missing?.id}/approve`, 'POST', {});
        expect(refused.error.reason).toBe('ACCOUNT_NOT_FOUND');
        expect((await enter(op, client.email)).status).toBe(404);
        const approved = await call(boss.jar, `${BASE}/requests/${asked?.id}/approve`, 'POST', {
            expiresInDays: 7
        });
        expect(approved.status).toBe(200);
        expect((await enter(op, client.email)).status).toBe(201);

        const mails = await getDb()
            .select({ to: emailOutbox.recipientUserId, template: emailOutbox.template })
            .from(emailOutbox);
        expect(mails).toContainEqual({ to: boss.userId, template: 'account.access-requested' });
        expect(mails).toContainEqual({ to: op.userId, template: 'account.access-decided' });
    });

    it('an expired access no longer enters, and assigning again replaces it', async () => {
        const [boss, op, client] = [await manager(), await operator(), await customer()];
        const first = await assign(boss, op.email, client.email, 1);
        await getDb()
            .update(accountAccessGrants)
            .set({ expiresAt: new Date(Date.now() - 1000) })
            .where(eq(accountAccessGrants.id, first.data.id));

        expect((await enter(op, client.email)).status).toBe(404);
        expect((await assign(boss, op.email, client.email)).status).toBe(201);
        expect((await enter(op, client.email)).status).toBe(201);
    });

    it('refuses to assign to somebody who cannot enter accounts', async () => {
        const [boss, plain, client] = [await manager(), await customer(), await customer()];

        const refused = await assign(boss, plain.email, client.email);

        expect(refused.status).toBe(409);
        expect(refused.error.reason).toBe('OPERATOR_WITHOUT_PERMISSION');
    });

    it('AC-22: the customer sees when, not who nor why, and can stop it', async () => {
        const { op, client, grantId } = await inside();
        const jar = new Jar();
        await harness.signIn({ jar, surface: 'web', email: client.email });
        const stranger = await person('stranger');
        await call(op.jar, `/api/v1/protected/users/${client.userId}`, 'PATCH', {
            firstName: 'Ana'
        });

        const history = await call(jar, `${BASE}/history`);
        const foreign = await call(stranger.jar, `${BASE}/history/grants/${grantId}`, 'DELETE');
        const fromInside = await call(op.jar, `${BASE}/history/grants/${grantId}`, 'DELETE');
        const stopped = await call(jar, `${BASE}/history/grants/${grantId}`, 'DELETE');

        expect(history.data.grants).toHaveLength(1);
        expect(history.data.sessions).toHaveLength(1);
        expect(history.data.sessions[0].areas).toEqual(['PROFILE']);
        const text = JSON.stringify(history.body);
        expect(text).not.toContain(op.userId);
        expect(text).not.toContain(op.email);
        expect(text).not.toContain(REASON);
        expect(foreign.status).toBe(404);
        expect(fromInside.status).toBe(403);
        expect(stopped.status).toBe(200);
        expect((await me(op.jar)).isAuthenticated).toBe(false);
    });
});
