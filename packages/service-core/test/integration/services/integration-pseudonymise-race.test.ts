/**
 * HOS-2780 AC-22 regression, two connections: a relay run in flight while an account
 * closes must not leave an event with the account's personal data behind.
 *
 * The interleaving: the relay (connection A) holds the relay lock, reads the account
 * as NOT closed (the closure has not committed) and writes a `user.created` carrying
 * the mailbox and phone, still uncommitted. The closure (connection B) then closes
 * the account and pseudonymises the account's events. Its UPDATE cannot see A's
 * uncommitted row, so without serialisation B commits first, A commits after, and
 * the personal event survives the closure. With the fix, B waits on the relay lock
 * until A commits and its UPDATE then rewrites A's row.
 */
import { randomUUID } from 'node:crypto';
import {
    accountClosureModel,
    type DrizzleClient,
    eq,
    integrationEvents,
    schema,
    sql,
    users
} from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
    createIntegrationReadPort,
    insertIntegrationEvents,
    pseudonymiseIntegrationEventsOfUser,
    tryAcquireIntegrationRelayLock
} from '../../../src/services/integration';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers';

afterAll(closeServiceTestPool);

const PHONE = '+5493442555777';

function clientDb(client: PoolClient): DrizzleClient {
    return drizzle({ client, schema }) as unknown as DrizzleClient;
}

/** Waits until `pid` is blocked on a lock, or `done()` is true; max ~5 s. */
async function untilBlockedOrDone(input: {
    readonly pid: number;
    readonly done: () => boolean;
}): Promise<void> {
    for (let i = 0; i < 100 && !input.done(); i++) {
        const { rows } = await getServiceTestPool().query<{ waiting: boolean }>(
            `SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1`,
            [input.pid]
        );
        if (rows[0]?.waiting) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

describe('AC-22 closure racing an in-flight relay run', () => {
    it('leaves no event with personal data once the closure commits', async () => {
        // Arrange: a committed account.
        const userId = randomUUID();
        const email = `race-${userId}@example.com`;
        await getServiceTestDb()
            .insert(users)
            .values({
                id: userId,
                slug: `race-${userId}`,
                email,
                displayName: 'Ana Race',
                emailVerified: true,
                lifecycleState: 'ACTIVE',
                contactInfo: { mobilePhone: PHONE }
            } as typeof users.$inferInsert);

        const relay = await getServiceTestPool().connect();
        const closure = await getServiceTestPool().connect();
        try {
            // Act 1: the relay run takes the lock, reads "not closed", writes PII.
            await relay.query('BEGIN');
            const relayTx = clientDb(relay);
            expect(await tryAcquireIntegrationRelayLock({ tx: relayTx })).toBe(true);
            const read = createIntegrationReadPort({ tx: relayTx });
            expect(await read.isUserClosed({ userId })).toBe(false);
            await insertIntegrationEvents({
                tx: relayTx,
                drafts: [
                    {
                        type: 'user.created',
                        occurredAt: new Date('2026-12-01T10:00:00Z'),
                        naturalKey: `user.created:${userId}`,
                        subject: { userId, vertical: null },
                        data: {
                            userId,
                            email,
                            displayName: 'Ana Race',
                            firstName: null,
                            lastName: null,
                            phones: { mobile: PHONE, whatsapp: null, work: null, home: null },
                            city: null,
                            region: null,
                            createdAt: '2026-12-01T10:00:00.000Z'
                        }
                    }
                ]
            });

            // Act 2: the closure runs while the relay is still open.
            await closure.query('BEGIN');
            const closurePid = (
                await closure.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            ).rows[0]?.pid as number;
            const closureTx = clientDb(closure);
            let closureDone = false;
            const closing = (async () => {
                await accountClosureModel.closeAccount({
                    tx: closureTx,
                    userId,
                    actorId: userId,
                    at: new Date()
                });
                await pseudonymiseIntegrationEventsOfUser({ tx: closureTx, userId });
            })().finally(() => {
                closureDone = true;
            });
            await untilBlockedOrDone({ pid: closurePid, done: () => closureDone });
            if (closureDone) {
                // Unserialised: the closure finished first; commit it before the relay.
                await closing;
                await closure.query('COMMIT');
                await relay.query('COMMIT');
            } else {
                // Serialised: the closure waits for the relay to commit.
                await relay.query('COMMIT');
                await closing;
                await closure.query('COMMIT');
            }

            // Assert: no stored event of the account carries its mailbox or phone.
            const stored = await getServiceTestDb()
                .select({ data: integrationEvents.data })
                .from(integrationEvents)
                .where(eq(integrationEvents.subjectUserId, userId));
            expect(stored).toHaveLength(1);
            const text = JSON.stringify(stored);
            expect(text).not.toContain(email);
            expect(text).not.toContain(PHONE);
            expect(stored[0]?.data).toMatchObject({
                email: `deleted-${userId}@pseudonym.invalid`
            });
        } finally {
            await relay.query('ROLLBACK').catch(() => undefined);
            await closure.query('ROLLBACK').catch(() => undefined);
            relay.release();
            closure.release();
            await getServiceTestDb()
                .execute(sql`DELETE FROM integration_fact WHERE row_id = ${userId}`)
                .catch(() => undefined);
        }
    });
});
