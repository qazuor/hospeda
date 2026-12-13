/**
 * HOS-2780 PR 5 (spec 7.12, AC-23) against PostgreSQL with COMMITTED data: the event
 * retention, one transaction per batch.
 *
 * - The batch loop: with a small batch size every expired event goes, over several
 *   transactions.
 * - A requeue (`dead` → `pending`) that runs while the retention is deciding is never
 *   cascaded away: the retention locks the deliveries it checked and reads them again,
 *   so the event and its requeued delivery stay.
 *
 * Other workers share this database, so every run is scoped to this file's events
 * (`onlyEventIds`), and the clock is moved forward instead of ageing the rows (the
 * append-only trigger forbids rewriting `created_at`).
 */
import { eq, integrationDeliveries, integrationEvents, sql } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteExpiredIntegrationEvents } from '../../../src/services/integration';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers';
import { insertClient, insertDelivery, insertEvents, userDraft } from './integration-outbox.kit';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long the retention may take to reach the locked delivery before the case fails. */
const LOCK_WAIT_DEADLINE_MS = 10_000;
const LOCK_POLL_MS = 25;

const ownedEventIds: string[] = [];
const ownedClientIds: string[] = [];

beforeAll(() => {
    getServiceTestDb();
});

afterAll(async () => {
    const pool = getServiceTestPool();
    if (ownedEventIds.length > 0) {
        await pool.query(
            "UPDATE integration_delivery SET status = 'dead' WHERE event_id = ANY($1::uuid[])",
            [ownedEventIds]
        );
        await deleteExpiredIntegrationEvents({
            now: new Date(Date.now() + 1000 * DAY_MS),
            onlyEventIds: ownedEventIds
        });
    }
    if (ownedClientIds.length > 0) {
        await pool.query('DELETE FROM integration_client WHERE id = ANY($1::uuid[])', [
            ownedClientIds
        ]);
    }
    await closeServiceTestPool();
});

/** Commits `count` events; returns their ids and the instant they were emitted. */
async function commitEvents(count: number) {
    const drafts = Array.from({ length: count }, () => userDraft());
    const stored = await insertEvents(getServiceTestDb(), drafts);
    ownedEventIds.push(...stored.ids);
    return stored;
}

/**
 * Waits until some backend is blocked by `blockerPid` (`pg_blocking_pids`): the
 * retention is waiting for the delivery lock the requeue holds. Fails past the deadline
 * instead of committing early, which would let the case pass without the race.
 */
async function waitUntilBlockedBy(blockerPid: number): Promise<void> {
    const deadline = Date.now() + LOCK_WAIT_DEADLINE_MS;
    for (;;) {
        const result = await getServiceTestPool().query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE wait_event_type = 'Lock' AND $1::int = ANY(pg_blocking_pids(pid))`,
            [blockerPid]
        );
        if ((result.rows[0]?.n ?? 0) > 0) return;
        if (Date.now() > deadline) {
            throw new Error(
                `the retention never waited for the requeue's lock (${LOCK_WAIT_DEADLINE_MS}ms)`
            );
        }
        await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    }
}

async function countEvents(ids: readonly string[]): Promise<number> {
    const result = await getServiceTestPool().query<{ n: number }>(
        'SELECT count(*)::int AS n FROM integration_event WHERE id = ANY($1::uuid[])',
        [ids]
    );
    return result.rows[0]?.n ?? 0;
}

describe('AC-23: integration-event retention, committed', () => {
    it('deletes every expired event over several batches', async () => {
        // Arrange: three events, two per batch.
        const { ids, createdAt } = await commitEvents(3);

        // Act
        const result = await deleteExpiredIntegrationEvents({
            now: new Date(createdAt.getTime() + 401 * DAY_MS),
            batchSize: 2,
            onlyEventIds: ids
        });

        // Assert
        expect(result.deleted).toBe(3);
        expect(await countEvents(ids)).toBe(0);
    });

    it('keeps an event whose dead delivery is requeued while the retention runs', async () => {
        // Arrange: one expired event whose only delivery is dead.
        const clientId = await insertClient(getServiceTestDb());
        ownedClientIds.push(clientId);
        const { ids, createdAt } = await commitEvents(1);
        const eventId = ids[0] ?? '';
        const deliveryId = await insertDelivery({
            tx: getServiceTestDb(),
            clientId,
            eventId,
            status: 'dead'
        });
        const requeue = await getServiceTestPool().connect();

        try {
            // Act: the requeue updates the delivery and holds its lock; the retention
            // starts meanwhile, and the requeue commits once the retention is actually
            // blocked on that lock (polled, never a fixed sleep).
            await requeue.query('BEGIN');
            const pid = await requeue.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
            await requeue.query(
                "UPDATE integration_delivery SET status = 'pending', attempts = 0 WHERE id = $1",
                [deliveryId]
            );
            const retention = deleteExpiredIntegrationEvents({
                now: new Date(createdAt.getTime() + 401 * DAY_MS),
                onlyEventIds: ids
            });
            await waitUntilBlockedBy(Number(pid.rows[0]?.pid));
            await requeue.query('COMMIT');
            const result = await retention;

            // Assert: nothing went; the requeued delivery is still there, pending.
            expect(result.deleted).toBe(0);
            expect(await countEvents(ids)).toBe(1);
            const [delivery] = await getServiceTestDb()
                .select({ status: integrationDeliveries.status })
                .from(integrationDeliveries)
                .where(eq(integrationDeliveries.id, deliveryId));
            expect(delivery?.status).toBe('pending');
            const [event] = await getServiceTestDb()
                .select({ n: sql<number>`count(*)::int` })
                .from(integrationEvents)
                .where(eq(integrationEvents.id, eventId));
            expect(event?.n).toBe(1);
        } finally {
            await requeue.query('ROLLBACK').catch(() => undefined);
            requeue.release();
        }
    });
});
