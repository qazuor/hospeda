/**
 * HOS-2780 PR 5 (spec 7.11, AC-19) against PostgreSQL: the historical backfill runs the
 * PRODUCTION translators over synthetic facts built from the current rows.
 *
 * - Running it twice yields the same events (natural key idempotency).
 * - A dry run counts what a real run writes, and writes nothing; with a pending fact it
 *   counts the row as inserted (an upper bound), where the real run defers it.
 * - Events come out `historical` and in `occurred_at` order: for a closed succession
 *   the root's `subscription.created` precedes the successor's, which precedes the
 *   `subscription.plan_changed` pointing at the successor; the terminated root still
 *   emits its creation.
 * - Live translation and the backfill write the same key for the same fact (creation,
 *   S38 plan change with its recorded txid, D-16), so neither duplicates the other;
 *   a status that moved after the live creation gets one `…:backfill` status change.
 *
 * Each case runs in a rolled-back transaction, restricted to its own rows. The
 * concurrent case (committed data, two connections) is in
 * integration-backfill-concurrency.test.ts.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { insertIntegrationEvents } from '../../../src/services/integration';
import { countIntegrationBackfillSourceRows } from '../../../src/services/integration/backfill-integration-sources';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    seedAccommodation,
    withServiceTestTransaction
} from './helpers';
import {
    backfill,
    insertPairs,
    insertS38Event,
    insertSubscription,
    storedEventsOf
} from './integration-backfill.kit';
import { insertUser, translate } from './integration-translators.kit';

afterAll(closeServiceTestPool);

const T0 = new Date('2026-01-10T12:00:00.000Z');
const T1 = new Date('2026-03-05T12:00:00.000Z');
const T2 = new Date('2026-03-20T12:00:00.000Z');

/** A closed succession: root CANCELLED (T0) succeeded at T2 by an ACTIVE successor (T1). */
async function seedClosedSuccession(tx: DrizzleClient) {
    const userId = await insertUser(tx, 'itr-backfill');
    const { a, b } = await insertPairs(tx);
    const rootId = await insertSubscription({
        tx,
        userId,
        pair: a,
        status: 'ACTIVE',
        createdAt: T0
    });
    const successorId = await insertSubscription({
        tx,
        userId,
        pair: b,
        status: 'ACTIVE',
        createdAt: T1,
        succeedsId: rootId
    });
    await tx.execute(
        sql`UPDATE subscription SET status = 'CANCELLED', succeeded_by_id = ${successorId},
            succeeded_at = ${T2} WHERE id = ${rootId}`
    );
    return { userId, rootId, successorId, a, b };
}

describe('AC-19: backfill', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'running it twice yields the same events, all historical, in occurred_at order',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { userId, rootId, successorId } = await seedClosedSuccession(tx);
                const { accommodationId, userId: ownerId } = await seedAccommodation(tx);
                const restrictTo = {
                    users: [userId, ownerId],
                    subscription: [rootId, successorId],
                    accommodations: [accommodationId]
                };

                // Act
                const first = await backfill({ tx, restrictTo });
                const afterFirst = await storedEventsOf({
                    tx,
                    ids: [userId, ownerId, rootId, successorId, accommodationId]
                });
                const second = await backfill({ tx, restrictTo });
                const afterSecond = await storedEventsOf({
                    tx,
                    ids: [userId, ownerId, rootId, successorId, accommodationId]
                });

                // Assert
                expect(first.failures).toEqual([]);
                expect(first.inserted).toBe(6);
                expect(afterFirst.map((event) => event.type).sort()).toEqual(
                    [
                        'listing.created',
                        'subscription.created',
                        'subscription.created',
                        'subscription.plan_changed',
                        'user.created',
                        'user.created'
                    ].sort()
                );
                expect(second).toMatchObject({ inserted: 0, skipped: first.inserted });
                expect(afterSecond).toEqual(afterFirst);
                expect(afterFirst.every((event) => event.historical)).toBe(true);
                const times = afterFirst.map((event) => event.occurredAt.getTime());
                expect(times).toEqual([...times].sort((left, right) => left - right));
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'closed succession: root created < successor created < plan_changed to the successor',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { userId, rootId, successorId, b } = await seedClosedSuccession(tx);

                // Act
                await backfill({ tx, restrictTo: { subscription: [rootId, successorId] } });
                const events = await storedEventsOf({ tx, ids: [rootId, successorId] });

                // Assert
                const seqOf = (key: string) =>
                    events.find((event) => event.naturalKey === key)?.seq ?? -1;
                const rootCreated = seqOf(`subscription.created:${rootId}`);
                const successorCreated = seqOf(`subscription.created:${successorId}`);
                const planChangedKey = `subscription.plan_changed:${successorId}:${b.planVersionId}:${T2.toISOString()}`;
                const planChanged = seqOf(planChangedKey);
                expect(rootCreated).toBeGreaterThan(0);
                expect(successorCreated).toBeGreaterThan(rootCreated);
                expect(planChanged).toBeGreaterThan(successorCreated);
                const root = events.find((e) => e.naturalKey === `subscription.created:${rootId}`);
                expect(root?.data).toMatchObject({ subscriptionId: rootId, status: 'CANCELLED' });
                expect(root?.occurredAt).toEqual(T0);
                const change = events.find((event) => event.naturalKey === planChangedKey);
                expect(change?.occurredAt).toEqual(T2);
                expect(change?.data).toMatchObject({
                    chainId: rootId,
                    direction: 'cycle_change',
                    fromSubscriptionId: rootId,
                    toSubscriptionId: successorId,
                    effectiveAt: T2.toISOString()
                });
                expect(userId).toBeTruthy();
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a dry run counts what the real run writes and writes nothing',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { rootId, successorId } = await seedClosedSuccession(tx);
                const restrictTo = { subscription: [rootId, successorId] };

                // Act
                const dry = await backfill({ tx, restrictTo, dryRun: true });
                const afterDry = await storedEventsOf({ tx, ids: [rootId, successorId] });
                const real = await backfill({ tx, restrictTo });

                // Assert
                expect(dry.dryRun).toBe(true);
                expect(dry.inserted).toBe(3);
                expect(afterDry).toEqual([]);
                expect(real.inserted).toBe(dry.inserted);
                expect(real.byType).toEqual(dry.byType);
            });
        }
    );
});

describe('AC-19: dry run counts are an upper bound', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'a row with a pending fact counts as inserted in a dry run, and is deferred by the real run',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: the subscription's INSERT fact stays pending (written in this
                // transaction, the relay can never translate it).
                const { rootId } = await seedClosedSuccession(tx);
                const restrictTo = { subscription: [rootId] };

                // Act
                const dry = await backfill({ tx, restrictTo, dryRun: true, keepFacts: true });
                const real = await backfill({ tx, restrictTo, keepFacts: true });

                // Assert: the dry run checks no pending fact; the real run defers the row.
                expect(dry.deferred).toBe(0);
                expect(dry.inserted).toBeGreaterThan(0);
                expect(real.deferred).toBe(1);
                expect(real.inserted).toBe(0);
                expect(dry.inserted).toBeGreaterThanOrEqual(real.inserted);
            });
        }
    );
});

describe('AC-19: source row count', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'counts one row per synthetic fact the sources yield, without building them',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: two subscriptions (two INSERTs) and one closed succession.
                const { rootId, successorId } = await seedClosedSuccession(tx);

                // Act
                const count = await countIntegrationBackfillSourceRows({
                    tx,
                    restrictTo: { subscription: [rootId, successorId] }
                });
                const none = await countIntegrationBackfillSourceRows({ tx, restrictTo: {} });

                // Assert
                expect(count).toBe(3);
                expect(none).toBe(0);
            });
        }
    );
});

describe('AC-19: chunked backfill', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'one chunk per window: same events as one chunk, in occurred_at order across chunks',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { userId, rootId, successorId } = await seedClosedSuccession(tx);
                const restrictTo = { users: [userId], subscription: [rootId, successorId] };
                const ids = [userId, rootId, successorId];

                // Act: a dry run in one chunk, then the real run one fact per chunk.
                const single = await backfill({ tx, restrictTo, dryRun: true });
                const chunked = await backfill({ tx, restrictTo, chunkSize: 1 });
                const events = await storedEventsOf({ tx, ids });
                const again = await backfill({ tx, restrictTo, chunkSize: 1 });

                // Assert
                expect(single.chunks).toBe(1);
                expect(chunked.chunks).toBeGreaterThan(1);
                expect(chunked.failures).toEqual([]);
                expect(chunked.byType).toEqual(single.byType);
                expect(events).toHaveLength(single.inserted);
                const times = events.map((event) => event.occurredAt.getTime());
                expect(times).toEqual([...times].sort((left, right) => left - right));
                expect(again).toMatchObject({ inserted: 0, skipped: chunked.inserted });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a status bridge due in a later chunk is built from the row read again in that chunk',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: a live creation at T0, a user created at T1, and the status
                // moved after both: the bridge falls in the second window.
                const userId = await insertUser(tx, 'itr-backfill');
                const { a } = await insertPairs(tx);
                const id = await insertSubscription({
                    tx,
                    userId,
                    pair: a,
                    status: 'PENDING_AUTHORIZATION',
                    createdAt: T0
                });
                const live = await translate({ tx, table: 'subscription', rowId: id });
                await insertIntegrationEvents({ tx, drafts: live });
                await tx.execute(sql`UPDATE users SET created_at = ${T1} WHERE id = ${userId}`);
                await tx.execute(
                    sql`UPDATE subscription SET status = 'ACTIVE', updated_at = ${T2} WHERE id = ${id}`
                );

                // Act
                const report = await backfill({
                    tx,
                    restrictTo: { users: [userId], subscription: [id] },
                    chunkSize: 1
                });
                const events = await storedEventsOf({ tx, ids: [userId, id] });

                // Assert
                expect(report.chunks).toBe(2);
                expect(events.map((event) => event.naturalKey)).toEqual([
                    `subscription.created:${id}`,
                    `user.created:${userId}`,
                    `subscription.status_changed:${id}:PENDING_AUTHORIZATION:ACTIVE:backfill`
                ]);
                expect(events[2]?.data).toMatchObject({
                    from: 'PENDING_AUTHORIZATION',
                    to: 'ACTIVE'
                });
            });
        }
    );
});

describe('AC-19: live translation and backfill write the same keys', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'a live creation is skipped; a status changed since then gets one …:backfill event',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: the live relay translated the INSERT, then the status moved
                // without a captured fact left (the kit settles the row's facts).
                const userId = await insertUser(tx, 'itr-backfill');
                const { a } = await insertPairs(tx);
                const id = await insertSubscription({
                    tx,
                    userId,
                    pair: a,
                    status: 'PENDING_AUTHORIZATION'
                });
                const live = await translate({ tx, table: 'subscription', rowId: id });
                await insertIntegrationEvents({ tx, drafts: live });
                await tx.execute(sql`UPDATE subscription SET status = 'ACTIVE' WHERE id = ${id}`);

                // Act
                const report = await backfill({ tx, restrictTo: { subscription: [id] } });
                const again = await backfill({ tx, restrictTo: { subscription: [id] } });
                const events = await storedEventsOf({ tx, ids: [id] });

                // Assert
                expect(report.byType).toEqual([
                    { type: 'subscription.created', inserted: 0, skipped: 1 },
                    { type: 'subscription.status_changed', inserted: 1, skipped: 0 }
                ]);
                expect(again.inserted).toBe(0);
                expect(events.map((event) => [event.naturalKey, event.historical])).toEqual([
                    [`subscription.created:${id}`, false],
                    [
                        `subscription.status_changed:${id}:PENDING_AUTHORIZATION:ACTIVE:backfill`,
                        true
                    ]
                ]);
                expect(events[1]?.data).toMatchObject({
                    from: 'PENDING_AUTHORIZATION',
                    to: 'ACTIVE'
                });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'an S38 change carries its recorded txid, so the backfill rebuilds the live key (D-16)',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: S38 in THIS transaction (event txid = the fact txid), live-translated.
                const userId = await insertUser(tx, 'itr-backfill');
                const { a, b } = await insertPairs(tx);
                const id = await insertSubscription({ tx, userId, pair: a, status: 'ACTIVE' });
                const txid = await tx.execute<{ txid: string }>(
                    sql`SELECT pg_current_xact_id()::text AS txid`
                );
                const effectiveAt = new Date('2026-06-01T03:00:00.000Z');
                await insertS38Event({
                    tx,
                    subscriptionId: id,
                    from: a,
                    to: b,
                    effectiveAt,
                    txid: String(txid.rows[0]?.txid)
                });
                await tx.execute(
                    sql`UPDATE subscription SET plan_version_id = ${b.planVersionId},
                        billing_option_id = ${b.billingOptionId} WHERE id = ${id}`
                );
                const live = await translate({ tx, table: 'subscription', rowId: id });
                await insertIntegrationEvents({ tx, drafts: live });

                // Act
                const report = await backfill({ tx, restrictTo: { subscription: [id] } });

                // Assert
                const key = `subscription.plan_changed:${id}:${b.planVersionId}:${effectiveAt.toISOString()}`;
                expect(live.map((draft) => draft.naturalKey)).toContain(key);
                expect(report.failures).toEqual([]);
                expect(report.byType).toContainEqual({
                    type: 'subscription.plan_changed',
                    inserted: 0,
                    skipped: 1
                });
                expect(report.inserted).toBe(0);
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'several pre-D-16 events onto one pair are reported APPLIED_CHANGE_AMBIGUOUS, never guessed',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: A→B, B→A, A→B recorded without txid; the row is on B.
                const userId = await insertUser(tx, 'itr-backfill');
                const { a, b } = await insertPairs(tx);
                const id = await insertSubscription({ tx, userId, pair: b, status: 'ACTIVE' });
                for (const [from, to, at] of [
                    [a, b, '2026-02-01T03:00:00.000Z'],
                    [b, a, '2026-03-01T03:00:00.000Z'],
                    [a, b, '2026-04-01T03:00:00.000Z']
                ] as const) {
                    await insertS38Event({
                        tx,
                        subscriptionId: id,
                        from,
                        to,
                        effectiveAt: new Date(at)
                    });
                }

                // Act
                const report = await backfill({ tx, restrictTo: { subscription: [id] } });

                // Assert: the B→A change is unique and emitted; both A→B are refused.
                expect(
                    report.failures.map((failure) => [failure.table, failure.rowId, failure.reason])
                ).toEqual([
                    ['subscription', id, 'IntegrationFactUndecidedError:APPLIED_CHANGE_AMBIGUOUS'],
                    ['subscription', id, 'IntegrationFactUndecidedError:APPLIED_CHANGE_AMBIGUOUS']
                ]);
                expect(report.byType).toContainEqual({
                    type: 'subscription.plan_changed',
                    inserted: 1,
                    skipped: 0
                });
            });
        }
    );
});
