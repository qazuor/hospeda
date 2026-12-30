import { auditLogEntries, emailOutbox, eq, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
afterAll(() => testDb.teardown());

it('resends a sent original, records the operator and leaves the retry without changed fields', async () => {
    const app = initApp();
    const db = getDb();
    const { id: actorId } = await createOwner();
    const id = crypto.randomUUID();
    const originalId = `outbox:${id}`;
    const requestId = crypto.randomUUID();
    await db.insert(emailOutbox).values({
        id,
        recipientEmail: `${id}@example.test`,
        status: 'sent',
        template: 'welcome_email',
        dedupKey: id,
        payload: { auditMustNotInclude: 'copy-only' }
    });
    async function post() {
        return app.request(`/api/v1/admin/outgoing-mail/${originalId}/resend`, {
            method: 'POST',
            headers: actorHeaders({
                id: actorId,
                role: RoleEnum.ADMIN,
                permissions: [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.DIRECT_EMAIL_SEND]
            }),
            body: JSON.stringify({ requestId })
        });
    }
    const first = await post();
    const retry = await post();
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    const [copy, ...extras] = await db
        .select()
        .from(emailOutbox)
        .where(eq(emailOutbox.resentFromId, id));
    expect(extras).toEqual([]);
    expect(copy).toMatchObject({ resentFromId: id, status: 'pending', template: 'welcome_email' });
    expect((await first.json()).data).toEqual({ id: `outbox:${copy?.id}`, alreadyQueued: false });
    expect((await retry.json()).data).toEqual({ id: `outbox:${copy?.id}`, alreadyQueued: true });

    const rows = await db
        .select()
        .from(auditLogEntries)
        .where(eq(auditLogEntries.actorId, actorId));
    const results = rows.filter((row) => row.intentId !== null);
    expect(results).toHaveLength(2);
    expect(results).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                actorId,
                targetId: originalId,
                entity: 'outgoing-mail',
                action: 'resend',
                statusCode: 200,
                changedFields: expect.arrayContaining(['resentFromId'])
            }),
            expect.objectContaining({
                actorId,
                targetId: originalId,
                entity: 'outgoing-mail',
                action: 'resend',
                statusCode: 200,
                changedFields: []
            })
        ])
    );
    expect(JSON.stringify(rows)).not.toContain('copy-only');
});
