/**
 * HOS-3829 (AC-F7b-16.3, 16.4, 16.6): confirming a group send over HTTP with the real group, the
 * real services and PostgreSQL. The races between two requests are proved in
 * `packages/service-core/test/integration/services/direct-email-group-concurrency.test.ts`.
 */
import { auditLogEntries, directEmailMessages, directEmailRecipients, eq, getDb } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { directEmailAdminRoutes } from '../../../src/routes/direct-email';
import type { AppBindings } from '../../../src/types';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const BASE = '/api/v1/admin/direct-emails';
let sender: { readonly id: string; readonly email: string };
let destinationId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    sender = await createOwner();
    destinationId = await createVerticalDestination();
});
afterAll(async () => testDb.teardown());

/** Somebody with a published venue, so in the group. */
async function join(): Promise<string> {
    const { id, email } = await createOwner();
    await createVerticalListing({
        vertical: VerticalEnum.VENUE,
        ownerId: id,
        destinationId,
        status: PublicationStatusEnum.PUBLISHED
    });
    return email;
}

async function call(path: string, body?: Record<string, unknown>) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (c, next) => {
        c.set('actor', {
            ...sender,
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.DIRECT_EMAIL_VIEW,
                PermissionEnum.DIRECT_EMAIL_SEND
            ],
            emailVerified: true
        } as never);
        await next();
    });
    app.route(BASE, directEmailAdminRoutes);
    const res = await app.request(`${BASE}${path}`, {
        ...(body && {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    });
    return { status: res.status, json: await res.json() };
}

/** The confirmation of somebody who is looking at the preview right now. */
async function confirmation(overrides: Record<string, unknown> = {}) {
    const { json } = await call('/segments/venue_published/audience');
    return {
        segment: 'venue_published',
        subject: 'Asunto privado',
        bodyJson: { type: 'doc', content: [{ type: 'text', text: 'Texto privado' }] },
        expectedCount: json.data.recipientCount,
        audienceRevision: json.data.audienceRevision,
        idempotencyKey: crypto.randomUUID(),
        ...overrides
    };
}

const messages = () => getDb().select().from(directEmailMessages);
const recipients = () => getDb().select().from(directEmailRecipients);

describe('POST /admin/direct-emails/group', () => {
    it('queues exactly the people of the preview, and repeats the answer to the same key', async () => {
        const people = [await join(), await join()];
        const body = await confirmation();

        const first = await call('/group', body);
        // A lost answer: the panel sends the same again after somebody else joined.
        await join();
        const second = await call('/group', body);

        expect(first.status).toBe(201);
        expect(second.status).toBe(200);
        expect(second.json.data).toEqual(first.json.data);
        expect(await messages()).toMatchObject([
            {
                id: first.json.data.messageId,
                groupStatus: 'queued',
                audienceTotal: 2,
                sentBy: sender.id
            }
        ]);
        const rows = await recipients();
        expect(rows.map(({ email }) => email).sort()).toEqual([...people].sort());
        expect(rows.every(({ status }) => status === 'pending')).toBe(true);
    });

    it('refuses a second send while the first one is in progress', async () => {
        await join();
        const first = await call('/group', await confirmation());
        await join();

        const { status, json } = await call('/group', await confirmation());

        expect(first.status).toBe(201);
        expect(status).toBe(409);
        expect(json.error.reason).toBe('DIRECT_EMAIL_GROUP_IN_PROGRESS');
        expect(await messages()).toHaveLength(1);
        expect(await recipients()).toHaveLength(1);
    });

    it('writes nothing when somebody joined since the preview, and goes on with the new one', async () => {
        await join();
        const old = await confirmation();
        const email = await join();

        const refused = await call('/group', old);

        expect(refused.status).toBe(409);
        expect(refused.json.error.details).toMatchObject({ recipientCount: 2 });
        expect(JSON.stringify(refused.json)).not.toContain(email);
        expect(await messages()).toEqual([]);

        const { idempotencyKey } = old;
        expect((await call('/group', await confirmation({ idempotencyKey }))).status).toBe(201);
        expect(await recipients()).toHaveLength(2);
    });

    it('answers 422 to a group with nobody', async () => {
        const { status, json } = await call('/group', await confirmation());

        expect(status).toBe(422);
        expect(json.error.reason).toBe('DIRECT_EMAIL_GROUP_EMPTY');
    });

    it('leaves the two rows of the audit without subject, body or addresses', async () => {
        const email = await join();
        await call('/group', await confirmation());

        const rows = await getDb()
            .select()
            .from(auditLogEntries)
            .where(eq(auditLogEntries.action, 'send-group'));
        expect(rows.map(({ statusCode }) => statusCode)).toEqual(
            expect.arrayContaining([null, 201])
        );
        expect(rows).toHaveLength(2);
        for (const value of ['privado', email, sender.email]) {
            expect(JSON.stringify(rows)).not.toContain(value);
        }
    });
});
