/**
 * HOS-2780 PR 5 (spec 7.11, AC-19) against PostgreSQL with COMMITTED data: the
 * backfill and the live relay write the same natural key for the same fact, so they
 * never duplicate it, whichever runs first and when both run at once (each on its own
 * connection: the backfill waits for the relay lock, the relay skips while the backfill
 * holds it).
 *
 * Other workers share this database, so every run is restricted to this file's rows
 * and "eventually translated" is polled with a deadline.
 */
import { randomUUID } from 'node:crypto';
import { eq, integrationEvents, integrationFacts, sql } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { translateIntegrationFacts } from '../../../src/services/integration';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers';
import { backfill } from './integration-backfill.kit';
import { production } from './integration-translators.kit';

const POLL_DEADLINE_MS = 20_000;
const POLL_INTERVAL_MS = 250;

const ownedUserIds = new Set<string>();

beforeAll(() => {
    getServiceTestDb();
});

afterAll(async () => {
    if (ownedUserIds.size > 0) {
        await getServiceTestPool().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
            [...ownedUserIds]
        ]);
    }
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

/** The stored `user.created` events of one user. */
async function createdEvents(userId: string) {
    return getServiceTestDb()
        .select({ historical: integrationEvents.historical })
        .from(integrationEvents)
        .where(eq(integrationEvents.naturalKey, `user.created:${userId}`));
}

async function pendingFacts(userId: string): Promise<number> {
    const [row] = await getServiceTestDb()
        .select({ n: sql<number>`count(*)::int` })
        .from(integrationFacts)
        .where(eq(integrationFacts.rowId, userId));
    return row?.n ?? 0;
}

/** Runs the relay on the user's facts until none is left; returns the events it inserted. */
async function relayUntilDrained(userId: string): Promise<number> {
    let inserted = 0;
    const deadline = Date.now() + POLL_DEADLINE_MS;
    for (;;) {
        const run = await translateIntegrationFacts({ ...production, rowIds: [userId] });
        inserted += run.inserted;
        if ((await pendingFacts(userId)) === 0) return inserted;
        if (Date.now() > deadline) {
            throw new Error(
                `facts not translated within ${POLL_DEADLINE_MS}ms (a long transaction elsewhere may hold the xmin back)`
            );
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
}

describe('AC-19: backfill and live translation never duplicate', () => {
    it('backfill first, relay after: one event, the relay skips its key', async () => {
        // Arrange
        const userId = await commitUser();

        // Act
        const report = await backfill({ restrictTo: { users: [userId] } });
        const relayInserted = await relayUntilDrained(userId);

        // Assert
        expect(report.inserted).toBe(1);
        expect(relayInserted).toBe(0);
        expect(await createdEvents(userId)).toEqual([{ historical: true }]);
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
        expect(await createdEvents(userId)).toEqual([{ historical: false }]);
    });

    it('both at once on two connections: exactly one event in total', async () => {
        // Arrange
        const userId = await commitUser();

        // Act
        const [report, firstRelay] = await Promise.all([
            backfill({ restrictTo: { users: [userId] } }),
            translateIntegrationFacts({ ...production, rowIds: [userId] })
        ]);
        const laterRelays = await relayUntilDrained(userId);

        // Assert
        expect(report.inserted + firstRelay.inserted + laterRelays).toBe(1);
        expect(await createdEvents(userId)).toHaveLength(1);
        expect(await pendingFacts(userId)).toBe(0);
    });
});
