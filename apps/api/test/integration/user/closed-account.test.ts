/**
 * A closed account is not restored nor given a new email (HOS-4501), against a real
 * PostgreSQL and through the routes of the panel.
 */
import { accountClosureModel, domainEventModel, getDb, sql, withTransaction } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { UserService } from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { fingerprintAddress } from '../../../src/services/email-outbox/bounced-address-log';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const app = initApp();
const REFUSED = { status: 409, code: 'ALREADY_EXISTS', reason: 'ACCOUNT_CLOSED' };
let actorId: string;

const request = async (path: string, method: string, body?: Record<string, unknown>) => {
    const response = await app.request(`/api/v1/admin/users/${path}`, {
        method,
        headers: actorHeaders({
            id: actorId,
            role: RoleEnum.SUPER_ADMIN,
            permissions: Object.values(PermissionEnum)
        }),
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const { error } = (await response.json()) as { error?: { code?: string; reason?: string } };
    return { status: response.status, code: error?.code, reason: error?.reason };
};

const readUser = async (id: string) => {
    const result = await getDb().execute(sql`
        SELECT email, deleted_at IS NOT NULL AS deleted FROM users WHERE id = ${id}::uuid`);
    return { email: String(result.rows[0]?.email), deleted: result.rows[0]?.deleted === true };
};

const pseudonymOf = (id: string) => ({ email: `deleted-${id}@pseudonym.invalid`, deleted: true });
const newEmail = () => `new-${crypto.randomUUID()}@example.com`;

/** The two ways an account is closed. Only the first one leaves an audit event. */
const CLOSURES = {
    'at the request of its owner': async (id: string) => {
        const { status } = await request(`${id}/close-on-request`, 'POST', { reason: 'HOS-4501' });
        expect(status).toBe(200);
    },
    'because nobody claimed it': async (id: string) => {
        await withTransaction((tx) =>
            accountClosureModel.closeAccount({
                tx,
                userId: id,
                actorId: id,
                at: new Date(),
                fingerprintAddress
            })
        );
    }
} as const;

beforeAll(async () => {
    validateApiEnv();
    await testDb.setup();
    actorId = (await createOwner()).id;
});

afterAll(async () => {
    await testDb.teardown();
});

describe.each(
    Object.keys(CLOSURES) as (keyof typeof CLOSURES)[]
)('an account closed %s', (closure) => {
    const createClosed = async () => {
        const { id } = await createOwner();
        await CLOSURES[closure](id);
        expect(await readUser(id)).toEqual(pseudonymOf(id));
        return id;
    };

    it('is not restored, and stays deleted', async () => {
        const id = await createClosed();

        expect(await request(`${id}/restore`, 'POST')).toEqual(REFUSED);
        expect(await readUser(id)).toEqual(pseudonymOf(id));
    });

    it.each(['PUT', 'PATCH'])('gets no new email by %s', async (method) => {
        const id = await createClosed();

        expect(await request(id, method, { email: newEmail() })).toEqual(REFUSED);
        expect(await readUser(id)).toEqual(pseudonymOf(id));
    });

    it('the service returns the refusal of a new email instead of throwing it', async () => {
        const id = await createClosed();
        const actor = {
            id: actorId,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        };

        const result = await new UserService({}).update(actor, id, { email: newEmail() });

        expect(result.error).toMatchObject({ code: REFUSED.code, reason: REFUSED.reason });
        expect(await readUser(id)).toEqual(pseudonymOf(id));
    });

    it('takes a form that carries the email it already has', async () => {
        const id = await createClosed();

        expect((await request(id, 'PATCH', { email: pseudonymOf(id).email })).status).toBe(200);
    });
});

const same = (id: string) => id;
const upper = (id: string) => id.toUpperCase();

it.each([
    { label: 'plain', eventId: same, requestId: same },
    { label: 'upper case in the request', eventId: same, requestId: upper },
    { label: 'upper case in the event', eventId: upper, requestId: same }
])('recognised by its event once its email was replaced: $label', async ({
    eventId,
    requestId
}) => {
    const { id } = await createOwner();
    await CLOSURES['because nobody claimed it'](id);
    await domainEventModel.insert({
        eventType: 'account.closed_on_request',
        entityType: 'user',
        entityId: eventId(id),
        actorId,
        actorType: 'admin',
        reason: 'HOS-4501',
        correlationId: crypto.randomUUID()
    });
    const email = newEmail();
    await getDb().execute(sql`UPDATE users SET email = ${email} WHERE id = ${id}::uuid`);

    expect(await request(`${requestId(id)}/restore`, 'POST')).toEqual(REFUSED);
    expect(await request(requestId(id), 'PATCH', { email: newEmail() })).toEqual(REFUSED);
    expect(await readUser(id)).toEqual({ email, deleted: true });
});

it('closing it with the id in upper case leaves the event with the id of the account', async () => {
    const { id } = await createOwner();
    await CLOSURES['at the request of its owner'](upper(id));

    const events = await domainEventModel.findByEntity({ entityType: 'user', entityId: id });
    expect(events.map((event) => event.eventType)).toContain('account.closed_on_request');
});

it('an email change waiting for a closure in flight does not overwrite the pseudonym', async () => {
    const { id } = await createOwner();
    let change: ReturnType<typeof request> | undefined;
    await withTransaction(async (tx) => {
        await accountClosureModel.lockAccount({ tx, userId: id });
        change = request(id, 'PATCH', { email: newEmail() });
        let blocked = 0;
        for (let attempt = 0; attempt < 400 && blocked === 0; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            const result = await getDb().execute(sql`
                SELECT count(*)::int AS blocked FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`);
            blocked = Number(result.rows[0]?.blocked);
        }
        expect(blocked).toBe(1);
        await accountClosureModel.closeAccount({
            tx,
            userId: id,
            actorId: id,
            at: new Date(),
            fingerprintAddress
        });
    });

    expect(await change).toEqual(REFUSED);
    expect(await readUser(id)).toEqual(pseudonymOf(id));
});

it('an ordinary account changes its email, is deleted and comes back', async () => {
    const { id } = await createOwner();
    const email = newEmail();

    expect((await request(id, 'PATCH', { email })).status).toBe(200);
    expect((await request(id, 'DELETE')).status).toBe(200);
    expect(await readUser(id)).toEqual({ email, deleted: true });
    expect((await request(`${id}/restore`, 'POST')).status).toBe(201);
    expect(await readUser(id)).toEqual({ email, deleted: false });
});
