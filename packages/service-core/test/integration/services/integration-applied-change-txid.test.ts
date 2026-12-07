/**
 * HOS-2780 D-16 against PostgreSQL: the PRODUCTION subscription translator, through the
 * production read port, ties a plan change fact to the `subscription.scheduled_change_applied`
 * event of its own transaction (the event's recorded `txid`), and refuses to guess among
 * several events written before D-16 (no `txid`).
 *
 * The legacy and foreign events are written by hand, as S38 wrote them before D-16 or
 * as another transaction would have: a rolled-back test transaction has one txid only.
 * Each case runs in a rolled-back transaction and translates the transaction's own facts.
 */
import { DomainEventModel, type DrizzleClient, sql, subscriptionScheduledChanges } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { applyScheduledChangeInTx } from '../../../src/services/billing/subscription/apply-scheduled-change.service.js';
import { IntegrationFactUndecidedError } from '../../../src/services/integration';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import { expectValid, insertPlan, insertUser, translate } from './integration-translators.kit';

afterAll(closeServiceTestPool);

const EFFECTIVE_AT = new Date('2026-06-01T03:00:00.000Z');
const APPLIED_AT = new Date('2026-06-01T09:00:00.000Z');

interface Pair {
    readonly planVersionId: string;
    readonly billingOptionId: string;
}

/** A monthly plan and its annual option: the two pairs a subscription moves between. */
async function insertPairs(tx: DrizzleClient): Promise<{ readonly a: Pair; readonly b: Pair }> {
    const plan = await insertPlan(tx);
    const option = await tx.execute<{ id: string }>(
        sql`INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
            VALUES (${plan.planVersionId}, 'annual', 1500000, 'ARS') RETURNING id`
    );
    return {
        a: { planVersionId: plan.planVersionId, billingOptionId: plan.billingOptionId },
        b: { planVersionId: plan.planVersionId, billingOptionId: String(option.rows[0]?.id) }
    };
}

/** Inserts an ACTIVE PRINCIPAL card subscription on the pair; returns its id. */
async function insertActiveSubscription(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly pair: Pair;
}): Promise<string> {
    const result = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO subscription (user_id, vertical, payment_method, status, class, plan_version_id, billing_option_id)
            VALUES (${input.userId}, 'accommodation', 'CARD', 'PENDING_AUTHORIZATION', 'PRINCIPAL',
                    ${input.pair.planVersionId}, ${input.pair.billingOptionId})
            RETURNING id`
    );
    const id = String(result.rows[0]?.id);
    await input.tx.execute(sql`UPDATE subscription SET status = 'ACTIVE' WHERE id = ${id}`);
    return id;
}

/** Writes an S38 event by hand: without `txid` (pre-D-16) or with another transaction's. */
async function insertS38Event(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly from: Pair;
    readonly to: Pair;
    readonly effectiveAt: Date;
    readonly txid?: string;
}): Promise<void> {
    await new DomainEventModel().insert({
        eventType: 'subscription.scheduled_change_applied',
        entityType: 'subscription',
        entityId: input.subscriptionId,
        actorType: 'job',
        correlationId: input.subscriptionId,
        reason: 'S38',
        occurredAt: input.effectiveAt,
        changes: [
            {
                field: 'plan_version_id',
                old: input.from.planVersionId,
                new: input.to.planVersionId
            },
            {
                field: 'billing_option_id',
                old: input.from.billingOptionId,
                new: input.to.billingOptionId
            },
            { field: 'effective_at', new: input.effectiveAt.toISOString() },
            ...(input.txid ? [{ field: 'txid', new: input.txid }] : [])
        ],
        tx: input.tx
    });
}

/** Moves the row onto `pair` with a raw write (no S38 event of this transaction). */
async function moveRaw(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly pair: Pair;
}): Promise<void> {
    await input.tx.execute(
        sql`UPDATE subscription SET plan_version_id = ${input.pair.planVersionId},
            billing_option_id = ${input.pair.billingOptionId} WHERE id = ${input.subscriptionId}`
    );
}

async function planChanged(tx: DrizzleClient, subscriptionId: string) {
    const drafts = await translate({ tx, table: 'subscription', rowId: subscriptionId });
    expectValid(drafts);
    return drafts.filter((draft) => draft.type === 'subscription.plan_changed');
}

describe('D-16: the applied change is the one of the fact transaction', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'S38 picks its own event over an earlier change onto the same pair by another transaction',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: A→B in transaction 1, B→A in 2 (both foreign), now S38 A→B.
                const userId = await insertUser(tx, 'itr-txid');
                const { a, b } = await insertPairs(tx);
                const subscriptionId = await insertActiveSubscription({ tx, userId, pair: a });
                const foreign = new Date('2026-03-01T03:00:00.000Z');
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: a,
                    to: b,
                    effectiveAt: foreign,
                    txid: '1'
                });
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: b,
                    to: a,
                    effectiveAt: new Date('2026-04-01T03:00:00.000Z'),
                    txid: '2'
                });
                await tx.insert(subscriptionScheduledChanges).values({
                    subscriptionId,
                    targetPlanVersionId: b.planVersionId,
                    targetBillingOptionId: b.billingOptionId,
                    effectiveAt: EFFECTIVE_AT
                });

                // Act
                const result = await applyScheduledChangeInTx({
                    subscriptionId,
                    now: APPLIED_AT,
                    tx
                });
                const changed = await planChanged(tx, subscriptionId);

                // Assert
                expect(result.outcome).toBe('APPLIED');
                expect(changed).toHaveLength(1);
                expect(changed[0]?.occurredAt).toEqual(EFFECTIVE_AT);
                expect(changed[0]?.naturalKey).toBe(
                    `subscription.plan_changed:${subscriptionId}:${b.planVersionId}:${EFFECTIVE_AT.toISOString()}`
                );
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'an event of another transaction is never picked: the raw move keeps the capture instant',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx, 'itr-txid');
                const { a, b } = await insertPairs(tx);
                const subscriptionId = await insertActiveSubscription({ tx, userId, pair: a });
                const foreign = new Date('2026-03-01T03:00:00.000Z');
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: a,
                    to: b,
                    effectiveAt: foreign,
                    txid: '1'
                });

                // Act
                await moveRaw({ tx, subscriptionId, pair: b });
                const changed = await planChanged(tx, subscriptionId);

                // Assert
                expect(changed).toHaveLength(1);
                expect(changed[0]?.occurredAt).not.toEqual(foreign);
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a single pre-D-16 event onto the pair is used',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx, 'itr-txid');
                const { a, b } = await insertPairs(tx);
                const subscriptionId = await insertActiveSubscription({ tx, userId, pair: a });
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: a,
                    to: b,
                    effectiveAt: EFFECTIVE_AT
                });

                // Act
                await moveRaw({ tx, subscriptionId, pair: b });
                const changed = await planChanged(tx, subscriptionId);

                // Assert
                expect(changed).toHaveLength(1);
                expect(changed[0]?.occurredAt).toEqual(EFFECTIVE_AT);
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'several pre-D-16 events onto the pair → APPLIED_CHANGE_AMBIGUOUS, never the latest',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx, 'itr-txid');
                const { a, b } = await insertPairs(tx);
                const subscriptionId = await insertActiveSubscription({ tx, userId, pair: a });
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: a,
                    to: b,
                    effectiveAt: new Date('2026-03-01T03:00:00.000Z')
                });
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: b,
                    to: a,
                    effectiveAt: new Date('2026-04-01T03:00:00.000Z')
                });
                await insertS38Event({
                    tx,
                    subscriptionId,
                    from: a,
                    to: b,
                    effectiveAt: EFFECTIVE_AT
                });

                // Act
                await moveRaw({ tx, subscriptionId, pair: b });
                const attempt = translate({ tx, table: 'subscription', rowId: subscriptionId });

                // Assert
                await expect(attempt).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
                await expect(attempt).rejects.toMatchObject({ code: 'APPLIED_CHANGE_AMBIGUOUS' });
            });
        }
    );
});
