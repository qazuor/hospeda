/**
 * HOS-2780 owner decision (2026-12-05) against PostgreSQL: one chargeback event per
 * charged-back payment, from REAL captured facts through the production read port.
 *
 * - `openReconciliationMark` opens `CONTRACARGO` with the first payment hung, then
 *   ACCUMULATES the second chargeback on the open mark (one more
 *   `reconciliation_mark_payment` row, no mark INSERT). Each hung row's INSERT fact
 *   emits its own `payment.refunded`; the mark's INSERT emits none, so the first
 *   payment is not emitted twice.
 * - Lifting the mark as `REVERSED` emits one `payment.chargeback_reversed` per payment.
 *
 * Every test runs in a rolled-back transaction and translates its own facts.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import type { IntegrationEventDraft } from '../../../src/services/integration';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import {
    expectValid,
    factsOf,
    insertPlan,
    insertUser,
    translate
} from './integration-translators.kit';

afterAll(closeServiceTestPool);

const FIRST_HUNG_AT = new Date('2027-02-12T10:00:00.000Z');
const SECOND_HUNG_AT = new Date('2027-03-14T08:15:00.000Z');

/** Inserts a SUCCEEDED provider payment of a subscription; returns its id. */
async function insertPayment(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly amount: number;
}): Promise<string> {
    const result = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO payment (subscription_id, amount, currency, status, provider, provider_fact_id, fact_at)
            VALUES (${input.subscriptionId}, ${input.amount}, 'ARS', 'SUCCEEDED',
                    'fake', ${crypto.randomUUID()}, now())
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

/** Opens (or accumulates on) the subscription's `CONTRACARGO` mark with one payment hung. */
async function chargeBack(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly paymentId: string;
    readonly hungAt: Date;
}) {
    return openReconciliationMark(
        {
            subject: { kind: 'SUBSCRIPTION', subscriptionId: input.subscriptionId },
            reason: 'CONTRACARGO',
            payment: { source: 'PAYMENT', id: input.paymentId },
            actor: { type: 'provider' },
            correlationId: crypto.randomUUID(),
            tx: input.tx
        },
        { markPayments: createPaymentReconciliationMarkPayments({ now: () => input.hungAt }) }
    );
}

/** Translates every `reconciliation_mark_payment` row hung on `markId`, in hanging order. */
async function translateHungRows(input: {
    readonly tx: DrizzleClient;
    readonly markId: string;
}): Promise<readonly IntegrationEventDraft[]> {
    const rows = await input.tx.execute<{ id: string }>(
        sql`SELECT id FROM reconciliation_mark_payment WHERE mark_id = ${input.markId} ORDER BY hung_at, id`
    );
    const drafts: IntegrationEventDraft[] = [];
    for (const row of rows.rows) {
        drafts.push(
            ...(await translate({
                tx: input.tx,
                table: 'reconciliation_mark_payment',
                rowId: String(row.id)
            }))
        );
    }
    return drafts;
}

describe('one chargeback event per charged-back payment (real facts)', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'two chargebacks on one open mark → two payment.refunded, two payment.chargeback_reversed',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: one subscription, two payments charged back a month apart.
                const userId = await insertUser(tx);
                const { planVersionId, billingOptionId } = await insertPlan(tx);
                const inserted = await tx.execute<{ id: string }>(
                    sql`INSERT INTO subscription (user_id, vertical, payment_method, status, class, plan_version_id, billing_option_id)
                        VALUES (${userId}, 'accommodation', 'CARD', 'ACTIVE', 'PRINCIPAL', ${planVersionId}, ${billingOptionId})
                        RETURNING id`
                );
                const subscriptionId = String(inserted.rows[0]?.id);
                const first = await insertPayment({ tx, subscriptionId, amount: 150000 });
                const second = await insertPayment({ tx, subscriptionId, amount: 160000 });
                const opened = await chargeBack({
                    tx,
                    subscriptionId,
                    paymentId: first,
                    hungAt: FIRST_HUNG_AT
                });
                const accumulated = await chargeBack({
                    tx,
                    subscriptionId,
                    paymentId: second,
                    hungAt: SECOND_HUNG_AT
                });
                const markId = opened.mark.id;

                // Act
                const fromMark = await translate({
                    tx,
                    table: 'reconciliation_mark',
                    rowId: markId
                });
                const refunded = await translateHungRows({ tx, markId });
                await tx.execute(
                    sql`UPDATE reconciliation_mark
                        SET lifted_at = '2027-04-02T09:30:00Z', lifted_by = ${userId}, chargeback_outcome = 'REVERSED'
                        WHERE id = ${markId}`
                );
                const allMarkDrafts = await translate({
                    tx,
                    table: 'reconciliation_mark',
                    rowId: markId
                });

                // Assert: the second chargeback accumulated, so there is ONE mark INSERT fact.
                expect([opened.outcome, accumulated.outcome]).toEqual(['OPENED', 'ACCUMULATED']);
                expect(accumulated.mark.id).toBe(markId);
                expect(
                    (await factsOf({ tx, table: 'reconciliation_mark', rowId: markId })).map(
                        (fact) => fact.op
                    )
                ).toEqual(['INSERT', 'UPDATE']);
                expect(fromMark).toEqual([]);
                expectValid(refunded);
                expect(refunded.map((draft) => [draft.naturalKey, draft.data])).toEqual([
                    [
                        `payment.refunded:chargeback:${markId}:payment:${first}`,
                        {
                            creditId: null,
                            paymentId: first,
                            manualPaymentId: null,
                            refundId: null,
                            subscriptionId,
                            chainId: subscriptionId,
                            sequence: null,
                            kind: 'chargeback',
                            amountMinor: 150000,
                            partial: false,
                            executedAt: FIRST_HUNG_AT.toISOString(),
                            currency: 'ARS'
                        }
                    ],
                    [
                        `payment.refunded:chargeback:${markId}:payment:${second}`,
                        {
                            creditId: null,
                            paymentId: second,
                            manualPaymentId: null,
                            refundId: null,
                            subscriptionId,
                            chainId: subscriptionId,
                            sequence: null,
                            kind: 'chargeback',
                            amountMinor: 160000,
                            partial: false,
                            executedAt: SECOND_HUNG_AT.toISOString(),
                            currency: 'ARS'
                        }
                    ]
                ]);
                expectValid(allMarkDrafts);
                expect(allMarkDrafts.map((draft) => draft.naturalKey)).toEqual([
                    `payment.chargeback_reversed:${markId}:payment:${first}`,
                    `payment.chargeback_reversed:${markId}:payment:${second}`
                ]);
                const reversed = (paymentId: string, amountMinor: number) => ({
                    creditId: null,
                    markId,
                    paymentId,
                    manualPaymentId: null,
                    subscriptionId,
                    chainId: subscriptionId,
                    sequence: null,
                    amountMinor,
                    reversedAt: '2027-04-02T09:30:00.000Z',
                    currency: 'ARS'
                });
                expect(allMarkDrafts.map((draft) => draft.data)).toEqual([
                    reversed(first, 150000),
                    reversed(second, 160000)
                ]);
                expect(allMarkDrafts[0]?.subject).toEqual({ userId, vertical: 'accommodation' });
            });
        }
    );
});
