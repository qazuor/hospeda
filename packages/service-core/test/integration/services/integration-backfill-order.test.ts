/**
 * HOS-2780 PR 5 (spec 7.11, AC-19) against PostgreSQL: `seq` order equals `occurred_at`
 * order across a chunked backfill, also for sources whose events are dated by another
 * instant than the row's last write.
 *
 * - An expired trial's `trial.ended` occurs at `ends_at`, not at `updated_at` (when the
 *   expiry was written): its source is windowed at `ends_at`, so an event that occurred
 *   between the two is written after it.
 * - An S38 `subscription.plan_changed` occurs at the recorded `effective_at`, not at the
 *   event's `occurred_at` (when S38 ran): the same.
 * - A draft that still falls before its window (a row whose `updated_at` precedes its
 *   `created_at`) is written and reported as a warning with its type and count.
 *
 * `set_updated_at` (extras 002) writes `updated_at = now()` on every UPDATE, so the
 * cases date the other rows around the real clock instead of setting `updated_at`.
 *
 * Each case runs in a rolled-back transaction, restricted to its own rows, one fact per
 * chunk.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@repo/logger', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/logger')>();
    return {
        ...actual,
        createLogger: (category: string) =>
            category === 'integration-backfill'
                ? { ...actual.createLogger(category), warn }
                : actual.createLogger(category)
    };
});

import { insertIntegrationEvents } from '../../../src/services/integration';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import {
    backfill,
    insertPairs,
    insertS38Event,
    insertSubscription,
    storedEventsOf
} from './integration-backfill.kit';
import { insertPlan, insertUser, translate } from './integration-translators.kit';

afterAll(closeServiceTestPool);

beforeEach(() => {
    warn.mockClear();
});

/** Sets a user's `created_at`. */
async function createdAt(tx: DrizzleClient, userId: string, at: string): Promise<void> {
    await tx.execute(sql`UPDATE users SET created_at = ${at}::timestamptz WHERE id = ${userId}`);
}

/** The stored events in `seq` order must also be in `occurred_at` order. */
function expectSeqFollowsOccurredAt(
    events: ReadonlyArray<{ readonly seq: number | bigint | string; readonly occurredAt: Date }>
) {
    const times = events.map((event) => event.occurredAt.getTime());
    expect(times).toEqual([...times].sort((left, right) => left - right));
}

describe('AC-19: seq order follows occurred_at across chunks', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'an expired trial ends at ends_at, before a user created between its end and its expiry write',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: trial 01-01 → 02-01, expiry written now; a user created 03-01.
                const ownerId = await insertUser(tx, 'itr-order');
                await createdAt(tx, ownerId, '2025-12-01T12:00:00Z');
                const otherId = await insertUser(tx, 'itr-order');
                await createdAt(tx, otherId, '2026-03-01T12:00:00Z');
                const { planId, planVersionId } = await insertPlan(tx);
                const inserted = await tx.execute<{ id: string }>(
                    sql`INSERT INTO trial (user_id, vertical, status, trial_plan_id,
                            floor_entitlements_version_id, floor_limits_version_id,
                            floor_trial_plan_version_id, started_at, ends_at,
                            email_pseudonym, deadlines_version)
                        VALUES (${ownerId}, 'accommodation', 'TRIAL_ACTIVE', ${planId},
                            ${planVersionId}, ${planVersionId}, ${planVersionId},
                            '2026-01-01T12:00:00Z', '2026-02-01T12:00:00Z', ${'b'.repeat(64)}, 1)
                        RETURNING id`
                );
                const trialId = String(inserted.rows[0]?.id);
                // `updated_at` becomes now (set_updated_at trigger): after 03-01.
                await tx.execute(
                    sql`UPDATE trial SET status = 'TRIAL_EXPIRED' WHERE id = ${trialId}`
                );

                // Act
                const report = await backfill({
                    tx,
                    restrictTo: { users: [ownerId, otherId], trial: [trialId] },
                    chunkSize: 1
                });
                const events = await storedEventsOf({ tx, ids: [ownerId, otherId, trialId] });

                // Assert
                expect(report.failures).toEqual([]);
                expect(report.chunks).toBeGreaterThan(1);
                expect(events.map((event) => event.naturalKey)).toEqual([
                    `user.created:${ownerId}`,
                    `trial.started:${trialId}`,
                    `trial.ended:${trialId}`,
                    `user.created:${otherId}`
                ]);
                expect(events[2]?.occurredAt).toEqual(new Date('2026-02-01T12:00:00Z'));
                expectSeqFollowsOccurredAt(events);
                expect(warn).not.toHaveBeenCalled();
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'an S38 change occurs at its effective_at, before a user created before S38 ran',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: subscription 01-10; change effective 02-01, applied by S38 on
                // 04-01; a user created 03-01.
                const ownerId = await insertUser(tx, 'itr-order');
                const otherId = await insertUser(tx, 'itr-order');
                await createdAt(tx, otherId, '2026-03-01T12:00:00Z');
                const { a, b } = await insertPairs(tx);
                const id = await insertSubscription({
                    tx,
                    userId: ownerId,
                    pair: b,
                    status: 'ACTIVE',
                    createdAt: new Date('2026-01-10T12:00:00Z')
                });
                const effectiveAt = new Date('2026-02-01T03:00:00.000Z');
                await insertS38Event({
                    tx,
                    subscriptionId: id,
                    from: a,
                    to: b,
                    effectiveAt,
                    occurredAt: new Date('2026-04-01T03:00:00.000Z')
                });

                // Act
                const report = await backfill({
                    tx,
                    restrictTo: { users: [otherId], subscription: [id] },
                    chunkSize: 1
                });
                const events = await storedEventsOf({ tx, ids: [otherId, id] });

                // Assert
                expect(report.failures).toEqual([]);
                expect(events.map((event) => event.naturalKey)).toEqual([
                    `subscription.created:${id}`,
                    `subscription.plan_changed:${id}:${b.planVersionId}:${effectiveAt.toISOString()}`,
                    `user.created:${otherId}`
                ]);
                expectSeqFollowsOccurredAt(events);
                expect(warn).not.toHaveBeenCalled();
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a draft dated before its window is written and reported with its type and count',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: a live creation dated far ahead, then a status change whose
                // `updated_at` (now: the set_updated_at trigger writes it) precedes that
                // creation; a user created between the two.
                const ownerId = await insertUser(tx, 'itr-order');
                const otherId = await insertUser(tx, 'itr-order');
                await createdAt(tx, otherId, '2099-02-01T12:00:00Z');
                const { a } = await insertPairs(tx);
                const id = await insertSubscription({
                    tx,
                    userId: ownerId,
                    pair: a,
                    status: 'PENDING_AUTHORIZATION',
                    createdAt: new Date('2099-03-01T12:00:00Z')
                });
                const live = await translate({ tx, table: 'subscription', rowId: id });
                await insertIntegrationEvents({ tx, drafts: live });
                await tx.execute(sql`UPDATE subscription SET status = 'ACTIVE' WHERE id = ${id}`);

                // Act
                const report = await backfill({
                    tx,
                    restrictTo: { users: [otherId], subscription: [id] },
                    chunkSize: 1
                });
                const events = await storedEventsOf({ tx, ids: [otherId, id] });

                // Assert: written (not lost), and reported.
                expect(report.failures).toEqual([]);
                expect(events.map((event) => event.naturalKey)).toContain(
                    `subscription.status_changed:${id}:PENDING_AUTHORIZATION:ACTIVE:backfill`
                );
                expect(warn).toHaveBeenCalledTimes(1);
                expect(warn.mock.calls[0]?.[0]).toMatchObject({
                    byType: { 'subscription.status_changed': 1 },
                    count: 1
                });
            });
        }
    );
});
