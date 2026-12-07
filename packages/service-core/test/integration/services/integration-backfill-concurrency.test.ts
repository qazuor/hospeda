/**
 * HOS-2780 PR 5 (spec 7.11, AC-19) against PostgreSQL with COMMITTED data: the
 * backfill and the live relay write the same natural key for the same fact, so they
 * never duplicate it, whichever runs first and when both run at once (each on its own
 * connection: the backfill waits for the relay lock, the relay skips while the backfill
 * holds it).
 *
 * A row whose change is captured but not translated yet belongs to the relay: the
 * backfill drains the committed facts first and leaves out any row that still has
 * one, so that row's event is written live (`historical: false`) and pushed, and a
 * pending status change is never repeated by a `…:backfill` bridge.
 *
 * Other workers share this database, so every run is restricted to this file's rows
 * and "eventually translated" is polled with a deadline.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, integrationDeliveries, integrationEvents, integrationFacts, sql } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    fanOutIntegrationDeliveries,
    translateIntegrationFacts
} from '../../../src/services/integration';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers';
import { backfill, insertPairs, insertSubscription } from './integration-backfill.kit';
import { insertUser, production } from './integration-translators.kit';

const POLL_DEADLINE_MS = 20_000;
const POLL_INTERVAL_MS = 250;

const ownedUserIds = new Set<string>();
const ownedSubscriptionIds = new Set<string>();
const ownedClientIds = new Set<string>();

beforeAll(() => {
    getServiceTestDb();
});

afterAll(async () => {
    const pool = getServiceTestPool();
    const cleanup = async (text: string, ids: ReadonlySet<string>) => {
        if (ids.size > 0) await pool.query(text, [[...ids]]).catch(() => undefined);
    };
    await cleanup(
        'DELETE FROM integration_delivery WHERE client_id = ANY($1::uuid[])',
        ownedClientIds
    );
    await cleanup('DELETE FROM integration_client WHERE id = ANY($1::uuid[])', ownedClientIds);
    await cleanup('DELETE FROM subscription WHERE id = ANY($1::uuid[])', ownedSubscriptionIds);
    await cleanup('DELETE FROM users WHERE id = ANY($1::uuid[])', ownedUserIds);
    await closeServiceTestPool();
});

/** Commits one user (its capture trigger writes the INSERT fact). */
async function commitUser(): Promise<string> {
    const id = randomUUID();
    ownedUserIds.add(id);
    await getServiceTestPool().query(
        `INSERT INTO users (id, slug, email, display_name, email_verified, lifecycle_state)
         VALUES ($1, $2, $3, 'Backfill Race', true, 'ACTIVE')`,
        [id, `backfill-race-${id}`, `backfill-race-${id}@example.com`]
    );
    return id;
}

/**
 * Commits an active client with a webhook, subscribed to `user.created`, whose fan-out
 * cursor starts at the current highest `seq` (as `createIntegrationClient` sets it).
 */
async function commitWebhookClient(): Promise<string> {
    const result = await getServiceTestPool().query<{ id: string }>(
        `INSERT INTO integration_client (slug, name, webhook_url, event_types, scopes, api_key_hash,
                                         signing_secret_enc, fan_out_seq)
         VALUES ($1, 'Backfill race', 'https://crm.example.com/hook', ARRAY['user.created']::varchar[],
                 ARRAY['events:read']::varchar[], $2, '{"ciphertext":"c","iv":"i","authTag":"t"}'::jsonb,
                 (SELECT coalesce(max(seq), 0) FROM integration_event))
         RETURNING id`,
        [`backfill-race-${randomUUID().slice(0, 8)}`, randomBytes(32).toString('hex')]
    );
    const id = String(result.rows[0]?.id);
    ownedClientIds.add(id);
    return id;
}

/** The stored `user.created` events of one user. */
async function createdEvents(userId: string) {
    return getServiceTestDb()
        .select({ id: integrationEvents.id, historical: integrationEvents.historical })
        .from(integrationEvents)
        .where(eq(integrationEvents.naturalKey, `user.created:${userId}`));
}

async function pendingFacts(rowId: string): Promise<number> {
    const [row] = await getServiceTestDb()
        .select({ n: sql<number>`count(*)::int` })
        .from(integrationFacts)
        .where(eq(integrationFacts.rowId, rowId));
    return row?.n ?? 0;
}

/** Runs the relay on one row's facts until none is left; returns the events it inserted. */
async function relayUntilDrained(rowId: string): Promise<number> {
    let inserted = 0;
    const deadline = Date.now() + POLL_DEADLINE_MS;
    for (;;) {
        const run = await translateIntegrationFacts({ ...production, rowIds: [rowId] });
        inserted += run.inserted;
        if ((await pendingFacts(rowId)) === 0) return inserted;
        if (Date.now() > deadline) {
            throw new Error(
                `facts not translated within ${POLL_DEADLINE_MS}ms (a long transaction elsewhere may hold the xmin back)`
            );
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
}

/** Runs the fan-out once, retrying while another suite holds the relay lock. */
async function fanOut(): Promise<void> {
    const deadline = Date.now() + POLL_DEADLINE_MS;
    for (;;) {
        const result = await fanOutIntegrationDeliveries({ clock: { now: () => new Date() } });
        if (result.skippedReason === null) return;
        if (Date.now() > deadline) throw new Error('relay lock held for too long');
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
}

describe('AC-19: backfill and live translation never duplicate', () => {
    it('a captured, untranslated row is left to the relay: its event is live and pushed', async () => {
        // Arrange: a webhook client, then a user whose INSERT fact nobody translated yet.
        const clientId = await commitWebhookClient();
        const userId = await commitUser();

        // Act
        const report = await backfill({ restrictTo: { users: [userId] } });
        const relayInserted = await relayUntilDrained(userId);
        await fanOut();

        // Assert: one event, written live (by the backfill's drain or the relay), and
        // the fan-out created its delivery.
        expect(report.inserted).toBe(0);
        expect(relayInserted).toBe(0);
        const events = await createdEvents(userId);
        expect(events.map((event) => event.historical)).toEqual([false]);
        const deliveries = await getServiceTestDb()
            .select({ id: integrationDeliveries.id })
            .from(integrationDeliveries)
            .where(
                and(
                    eq(integrationDeliveries.clientId, clientId),
                    eq(integrationDeliveries.eventId, events[0]?.id ?? '')
                )
            );
        expect(deliveries).toHaveLength(1);
    });

    it('relay first, backfill after: one event, the backfill skips its key', async () => {
        // Arrange
        const userId = await commitUser();

        // Act
        const relayInserted = await relayUntilDrained(userId);
        const report = await backfill({ restrictTo: { users: [userId] } });

        // Assert
        expect(relayInserted).toBe(1);
        expect(report).toMatchObject({ inserted: 0, skipped: 1 });
        expect((await createdEvents(userId)).map((event) => event.historical)).toEqual([false]);
    });

    it('both at once on two connections: exactly one event, live', async () => {
        // Arrange
        const userId = await commitUser();

        // Act
        const [report] = await Promise.all([
            backfill({ restrictTo: { users: [userId] } }),
            translateIntegrationFacts({ ...production, rowIds: [userId] })
        ]);
        await relayUntilDrained(userId);

        // Assert
        expect(report.inserted).toBe(0);
        expect((await createdEvents(userId)).map((event) => event.historical)).toEqual([false]);
        expect(await pendingFacts(userId)).toBe(0);
    });

    it('a pending status change is emitted once, live, never also as a …:backfill bridge', async () => {
        // Arrange: the relay translated the subscription's creation; then its status
        // moved PENDING_AUTHORIZATION → ACTIVE and that fact is still untranslated.
        const db = getServiceTestDb();
        const userId = await insertUser(db, 'backfill-race');
        ownedUserIds.add(userId);
        const { a } = await insertPairs(db);
        const subscriptionId = await insertSubscription({
            tx: db,
            userId,
            pair: a,
            status: 'PENDING_AUTHORIZATION'
        });
        ownedSubscriptionIds.add(subscriptionId);
        await relayUntilDrained(subscriptionId);
        await getServiceTestPool().query(
            "UPDATE subscription SET status = 'ACTIVE' WHERE id = $1",
            [subscriptionId]
        );

        // Act
        const report = await backfill({ restrictTo: { subscription: [subscriptionId] } });
        await relayUntilDrained(subscriptionId);

        // Assert
        const changes = await db
            .select({
                naturalKey: integrationEvents.naturalKey,
                historical: integrationEvents.historical
            })
            .from(integrationEvents)
            .where(
                and(
                    eq(integrationEvents.type, 'subscription.status_changed'),
                    sql`${integrationEvents.data} ->> 'subscriptionId' = ${subscriptionId}`
                )
            );
        expect(changes).toHaveLength(1);
        expect(changes[0]?.historical).toBe(false);
        expect(changes[0]?.naturalKey).not.toMatch(/:backfill$/);
        expect(report.byType).not.toContainEqual(
            expect.objectContaining({ type: 'subscription.status_changed', inserted: 1 })
        );
    });
});
