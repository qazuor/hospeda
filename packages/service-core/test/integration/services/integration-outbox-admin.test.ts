/**
 * HOS-2780 PR 5 against PostgreSQL: the event retention (spec 7.12, AC-23) and the
 * admin outbox operations (spec 7.9): deliveries list, counts, requeue and the
 * quarantined events list.
 *
 * - Retention deletes only events emitted more than 400 days ago whose deliveries are
 *   all terminal (their deliveries go by cascade); an event with a pending delivery,
 *   and a 399-day event, stay. It passes the append-only trigger only through its flag.
 * - Requeue resets attempts and the 7-day window anchor (`first_attempt_at`) of failed
 *   and dead rows, and leaves delivered, pending and leased rows alone.
 *
 * Every case runs in a rolled-back transaction and only touches its own rows.
 */
import {
    type DrizzleClient,
    eq,
    inArray,
    integrationAdminModel,
    integrationDeliveries,
    integrationEvents,
    sql
} from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { deleteExpiredIntegrationEvents } from '../../../src/services/integration';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import { insertClient, insertDelivery, insertEvents, userDraft } from './integration-outbox.kit';

afterAll(closeServiceTestPool);

const DAY_MS = 24 * 60 * 60 * 1000;

async function existing(tx: DrizzleClient, ids: readonly string[]): Promise<string[]> {
    const rows = await tx
        .select({ id: integrationEvents.id })
        .from(integrationEvents)
        .where(inArray(integrationEvents.id, [...ids]));
    return rows.map((row) => row.id).sort();
}

describe('AC-23: integration-event retention', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'deletes only events past 400 days whose deliveries are all terminal',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: one event per case, all emitted at the same instant.
                const clientA = await insertClient(tx);
                const clientB = await insertClient(tx);
                const { ids, createdAt } = await insertEvents(tx, [
                    userDraft(),
                    userDraft(),
                    userDraft()
                ]);
                const [terminal = '', pending = '', none = ''] = ids;
                const terminalDelivery = await insertDelivery({
                    tx,
                    clientId: clientA,
                    eventId: terminal,
                    status: 'delivered'
                });
                await insertDelivery({ tx, clientId: clientB, eventId: terminal, status: 'dead' });
                await insertDelivery({
                    tx,
                    clientId: clientA,
                    eventId: pending,
                    status: 'delivered'
                });
                await insertDelivery({
                    tx,
                    clientId: clientB,
                    eventId: pending,
                    status: 'pending'
                });

                // Act 1: 399 days later.
                const early = await deleteExpiredIntegrationEvents({
                    tx,
                    now: new Date(createdAt.getTime() + 399 * DAY_MS),
                    onlyEventIds: ids
                });

                // Assert 1: nothing is old enough.
                expect(early.deleted).toBe(0);
                expect(await existing(tx, ids)).toEqual([...ids].sort());

                // Act 2: 401 days later.
                const late = await deleteExpiredIntegrationEvents({
                    tx,
                    now: new Date(createdAt.getTime() + 401 * DAY_MS),
                    onlyEventIds: ids
                });

                // Assert 2: the all-terminal and the delivery-less events go, with their
                // deliveries; the one with a pending delivery stays.
                expect(late.deleted).toBe(2);
                expect(await existing(tx, ids)).toEqual([pending]);
                expect(none).not.toBe('');
                const [cascaded] = await tx
                    .select({ n: sql<number>`count(*)::int` })
                    .from(integrationDeliveries)
                    .where(eq(integrationDeliveries.id, terminalDelivery));
                expect(cascaded?.n).toBe(0);
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'without the retention flag the trigger still rejects a DELETE (AC-3)',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { ids } = await insertEvents(tx, [userDraft()]);

                // Act + Assert: after a retention run the flag is off again.
                await deleteExpiredIntegrationEvents({ tx, now: new Date(), onlyEventIds: ids });
                await expect(
                    tx.transaction(async (savepoint) => {
                        await savepoint.execute(
                            sql`DELETE FROM integration_event WHERE id = ${ids[0] ?? ''}`
                        );
                    })
                ).rejects.toThrow();
            });
        }
    );
});

describe('admin outbox operations', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'lists and counts deliveries; requeue resets failed and dead rows only',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const clientId = await insertClient(tx);
                const { ids } = await insertEvents(tx, [
                    userDraft(),
                    userDraft(),
                    userDraft(),
                    userDraft(),
                    userDraft()
                ]);
                const [e1 = '', e2 = '', e3 = '', e4 = '', e5 = ''] = ids;
                const failed = await insertDelivery({
                    tx,
                    clientId,
                    eventId: e1,
                    status: 'failed'
                });
                const dead = await insertDelivery({ tx, clientId, eventId: e2, status: 'dead' });
                const delivered = await insertDelivery({
                    tx,
                    clientId,
                    eventId: e3,
                    status: 'delivered'
                });
                await insertDelivery({ tx, clientId, eventId: e4, status: 'pending' });
                const leased = await insertDelivery({
                    tx,
                    clientId,
                    eventId: e5,
                    status: 'failed',
                    lockedUntil: new Date(Date.now() + 60 * 60 * 1000)
                });
                const now = new Date();

                // Act: list, count, requeue.
                const page = await integrationAdminModel.listDeliveries({
                    tx,
                    clientId,
                    status: 'failed',
                    page: 1,
                    pageSize: 10
                });
                const counts = (await integrationAdminModel.countDeliveriesByClient({ tx })).filter(
                    (row) => row.clientId === clientId
                );
                const byIds = await integrationAdminModel.requeueDeliveries({
                    tx,
                    ids: [failed, delivered, leased],
                    now
                });
                const byStatus = await integrationAdminModel.requeueDeliveries({
                    tx,
                    clientId,
                    status: 'dead',
                    now
                });

                // Assert
                expect(page.total).toBe(2);
                expect(page.items.map((row) => row.id).sort()).toEqual([failed, leased].sort());
                expect(page.items[0]).toMatchObject({ clientId, eventType: 'user.created' });
                expect(Object.keys(page.items[0] ?? {})).not.toContain('apiKeyHash');
                expect(Object.fromEntries(counts.map((row) => [row.status, row.count]))).toEqual({
                    pending: 1,
                    failed: 2,
                    dead: 1
                });
                expect(byIds).toBe(1);
                expect(byStatus).toBe(1);
                const rows = await tx
                    .select()
                    .from(integrationDeliveries)
                    .where(inArray(integrationDeliveries.id, [failed, dead, delivered, leased]));
                const row = (id: string) => rows.find((candidate) => candidate.id === id);
                for (const id of [failed, dead]) {
                    expect(row(id)).toMatchObject({
                        status: 'pending',
                        attempts: 0,
                        firstAttemptAt: null,
                        nextAttemptAt: now,
                        lockedUntil: null,
                        lastError: 'http_503'
                    });
                }
                expect(row(delivered)?.status).toBe('delivered');
                expect(row(leased)).toMatchObject({ status: 'failed', attempts: 6 });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'lists quarantined events with their reason, newest first',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { ids } = await insertEvents(tx, [userDraft({ email: '' }), userDraft()]);

                // Act
                const page = await integrationAdminModel.listQuarantinedEvents({
                    tx,
                    page: 1,
                    pageSize: 100
                });

                // Assert
                const mine = page.items.filter((item) => ids.includes(item.id));
                expect(mine).toHaveLength(1);
                expect(mine[0]).toMatchObject({ id: ids[0], type: 'user.created' });
                expect(mine[0]?.quarantineReason).toContain('data.email');
            });
        }
    );
});
