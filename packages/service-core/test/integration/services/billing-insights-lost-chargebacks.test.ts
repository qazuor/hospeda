import { eq, payments, reconciliationMarks } from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedInsightsPrincipal } from './support/insights-fixtures.js';
import { adjustmentsIn, adjustmentsOf } from './support/insights-money-adjustments.js';
import {
    seedMoneyMark,
    seedMoneyPayment,
    seedMoneyRefund,
    seedOneTimeInstance
} from './support/insights-money-fixtures.js';

afterAll(closeServiceTestPool);

const at = (value: string) => new Date(value);
const APRIL_20 = at('2026-04-20T15:00:00.000Z');

describe('a lost chargeback', () => {
    it('counts once, by its first mark, for what was not refunded until then', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId, userId } = await seedInsightsPrincipal(tx);
            const paymentId = await seedMoneyPayment(tx, { subscriptionId, receiptAt: APRIL_20 });
            const won = await seedMoneyPayment(tx, { subscriptionId, receiptAt: APRIL_20 });
            const lostAt = at('2026-06-10T15:00:00.000Z');
            const mark = (id: string, liftedAt: Date, outcome: 'UPHELD' | 'REVERSED') =>
                seedMoneyMark(tx, {
                    subscriptionId,
                    reason: 'CONTRACARGO',
                    paymentId: id,
                    hungAt: APRIL_20,
                    lifted: { at: liftedAt, by: userId, outcome }
                });
            const markId = await mark(paymentId, lostAt, 'UPHELD');
            await mark(paymentId, at('2026-07-10T15:00:00.000Z'), 'UPHELD');
            await mark(won, lostAt, 'REVERSED');
            const refund = { paymentId, amount: 300_000 };
            await seedMoneyRefund(tx, { ...refund, executedAt: lostAt });
            await seedMoneyRefund(tx, {
                ...refund,
                executedAt: at('2026-06-11T15:00:00.000Z')
            });
            await tx
                .update(payments)
                .set({ refundedAmount: 600_000 })
                .where(eq(payments.id, paymentId));

            expect((await adjustmentsIn(tx, '2026-06', [paymentId, won])).lostChargebacks).toEqual([
                {
                    markId,
                    lostAt,
                    eventId: paymentId,
                    source: 'PROVIDER',
                    subscriptionId,
                    addonInstanceId: null,
                    userId,
                    internal: false,
                    amountMinor: 700_000
                }
            ]);
            expect((await adjustmentsIn(tx, '2026-05', [paymentId, won])).lostChargebacks).toEqual(
                []
            );
            expect((await adjustmentsIn(tx, '2026-07', [paymentId, won])).lostChargebacks).toEqual(
                []
            );
        });
    });

    it('counts a payment lost after an earlier chargeback was won', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId, userId } = await seedInsightsPrincipal(tx);
            const paymentId = await seedMoneyPayment(tx, { subscriptionId, receiptAt: APRIL_20 });
            const mark = (liftedAt: Date, outcome: 'UPHELD' | 'REVERSED') =>
                seedMoneyMark(tx, {
                    subscriptionId,
                    reason: 'CONTRACARGO',
                    paymentId,
                    hungAt: APRIL_20,
                    lifted: { at: liftedAt, by: userId, outcome }
                });
            await mark(at('2026-05-10T15:00:00.000Z'), 'REVERSED');
            const markId = await mark(at('2026-06-10T15:00:00.000Z'), 'UPHELD');

            const { lostChargebacks } = await adjustmentsOf(tx, [paymentId]);
            expect(lostChargebacks).toMatchObject([{ markId, eventId: paymentId }]);
        });
    });

    it('finds the payment of a one-time add-on in the event that opened the mark', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { instanceId, userId } = await seedOneTimeInstance(tx);
            const paymentId = await seedMoneyPayment(tx, {
                addonInstanceId: instanceId,
                receiptAt: APRIL_20
            });
            for (const liftedAt of [APRIL_20, at('2026-05-20T15:00:00.000Z')]) {
                const { mark } = await openReconciliationMark({
                    subject: { kind: 'ADDON_INSTANCE', addonInstanceId: instanceId },
                    reason: 'CONTRACARGO',
                    actor: { type: 'provider' },
                    correlationId: crypto.randomUUID(),
                    detail: [{ field: 'payment.id', new: paymentId }],
                    tx
                });
                await tx
                    .update(reconciliationMarks)
                    .set({ liftedAt, liftedBy: userId, chargebackOutcome: 'UPHELD' })
                    .where(eq(reconciliationMarks.id, mark.id));
            }

            const { lostChargebacks } = await adjustmentsOf(tx, [paymentId]);
            expect(lostChargebacks).toMatchObject([
                { eventId: paymentId, amountMinor: 1_000_000, lostAt: APRIL_20 }
            ]);
            expect((await adjustmentsIn(tx, '2026-05', [paymentId])).lostChargebacks).toEqual([]);
        });
    });

    it('reads many with as many queries as none', async () => {
        await withServiceTestTransaction(async (tx) => {
            const select = vi.spyOn(tx, 'select');
            const month = '2027-08';
            await adjustmentsIn(tx, month, []);
            const queriesForNone = select.mock.calls.length;
            const { id: subscriptionId, userId } = await seedInsightsPrincipal(tx);
            const ids: string[] = [];
            for (let i = 0; i < 5; i++) {
                const paymentId = await seedMoneyPayment(tx, {
                    subscriptionId,
                    receiptAt: APRIL_20
                });
                ids.push(paymentId);
                await seedMoneyMark(tx, {
                    subscriptionId,
                    reason: 'CONTRACARGO',
                    paymentId,
                    hungAt: APRIL_20,
                    lifted: {
                        at: at('2027-08-10T15:00:00.000Z'),
                        by: userId,
                        outcome: 'UPHELD'
                    }
                });
            }
            select.mockClear();

            const { lostChargebacks } = await adjustmentsIn(tx, month, ids);

            expect(lostChargebacks).toHaveLength(5);
            expect(select.mock.calls.length).toBe(queriesForNone);
        });
    });
});
