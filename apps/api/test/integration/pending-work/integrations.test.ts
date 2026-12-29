import {
    eq,
    getDb,
    inArray,
    integrationClients,
    integrationDeliveries,
    integrationEvents,
    sql
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { setupPendingQueueApi } from './queue-test-helpers';

const view = PermissionEnum.INTEGRATION_CLIENT_VIEW;
const manage = PermissionEnum.INTEGRATION_CLIENT_MANAGE;
const api = setupPendingQueueApi([view, manage]);
const key = 'failedIntegrations';

it('counts dead deliveries across clients, excluding retryable failures', async () => {
    const db = getDb();
    const path = 'integrations/deliveries?status=dead';
    const baseline = await api.total(path);
    const oldest = new Date('1900-01-02T00:00:00Z');
    const clientId = crypto.randomUUID();
    await db.insert(integrationClients).values({
        id: clientId,
        slug: `pending-${clientId}`,
        name: 'Pending work fixture',
        apiKeyHash: clientId.replaceAll('-', '').repeat(2),
        signingSecretEnc: { ciphertext: 'fixture', iv: 'fixture', authTag: 'fixture' }
    });
    const events = await db
        .insert(integrationEvents)
        .values(
            [0, 1].map(() => ({
                seq: sql`nextval('integration_event_seq')`,
                type: 'user.created' as const,
                occurredAt: oldest,
                naturalKey: `fixture:${crypto.randomUUID()}`,
                data: {}
            }))
        )
        .returning();
    const rows = await db
        .insert(integrationDeliveries)
        .values(
            events.map((event, index) => ({
                clientId,
                eventId: event.id,
                status: index === 0 ? ('dead' as const) : ('failed' as const),
                attempts: 1,
                firstAttemptAt: new Date('1899-01-01T00:00:00Z'),
                updatedAt: index === 0 ? oldest : new Date('1900-01-01T00:00:00Z')
            }))
        )
        .returning();
    try {
        expect(await api.read()).toContainEqual({
            key,
            status: 'ok',
            count: baseline + 1,
            oldestAt: oldest.toISOString()
        });
        expect(await api.total(path)).toBe(baseline + 1);
        expect(
            await db
                .select()
                .from(integrationDeliveries)
                .where(eq(integrationDeliveries.clientId, clientId))
        ).toEqual(expect.arrayContaining(rows));
    } finally {
        await db.delete(integrationDeliveries).where(eq(integrationDeliveries.clientId, clientId));
        await db.transaction(async (tx) => {
            await tx.execute(sql`SET LOCAL app.integration_retention = 'on'`);
            await tx.delete(integrationEvents).where(
                inArray(
                    integrationEvents.id,
                    events.map(({ id }) => id)
                )
            );
        });
        await db.delete(integrationClients).where(eq(integrationClients.id, clientId));
    }
});

it.each([view, manage])('omits the queue with only %s', async (permission) => {
    expect((await api.read([permission])).map((queue) => queue.key)).not.toContain(key);
});
