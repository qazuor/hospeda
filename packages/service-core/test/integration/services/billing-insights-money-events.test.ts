import {
    and,
    type DrizzleClient,
    eq,
    gte,
    inArray,
    lt,
    payments,
    reconciliationMarks,
    setDb,
    subscriptions
} from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
    moneyEventsQuery,
    parseInsightsMonth,
    readMoneyEventAdjustments
} from '../../../src/index.js';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import { seedInsightsPrincipal } from './support/insights-fixtures.js';
import {
    makeInternal,
    seedMoneyManualPayment,
    seedMoneyMark,
    seedMoneyPayment,
    seedMoneyRefund,
    seedOneTimeInstance
} from './support/insights-money-fixtures.js';

afterAll(closeServiceTestPool);

const at = (value: string) => new Date(value);
const APRIL_20 = at('2026-04-20T15:00:00.000Z');

async function readEvent(tx: DrizzleClient, id: string, includeInternal = false) {
    const events = moneyEventsQuery({ includeInternal });
    const rows = await tx.select().from(events).where(eq(events.id, id));
    expect(rows.length).toBeLessThanOrEqual(1);
    return rows[0];
}

/** The credited payments of a month, among the given ones, as a consumer asks for them. */
async function creditedIn(tx: DrizzleClient, month: string, ids: readonly string[]) {
    const { monthStart, nextMonthStart } = parseInsightsMonth({ month, now: APRIL_20 });
    const events = moneyEventsQuery();
    const rows = await tx
        .select({ id: events.id })
        .from(events)
        .where(
            and(
                inArray(events.id, [...ids]),
                eq(events.bucket, 'CREDITED'),
                gte(events.creditedAt, monthStart),
                lt(events.creditedAt, nextMonthStart)
            )
        );
    return rows.map((row) => row.id);
}

/** The adjustments of the given payments only: files of one worker share their database. */
async function adjustmentsOf(
    tx: DrizzleClient,
    ids: readonly string[],
    query: { readonly from?: Date; readonly to?: Date; readonly includeInternal?: boolean } = {}
) {
    const all = await readMoneyEventAdjustments({ ...query, executor: tx });
    return {
        refunds: all.refunds.filter((row) => ids.includes(row.eventId)),
        lostChargebacks: all.lostChargebacks.filter((row) => ids.includes(row.eventId))
    };
}

async function adjustmentsIn(tx: DrizzleClient, month: string, ids: readonly string[]) {
    const { monthStart, nextMonthStart } = parseInsightsMonth({ month, now: APRIL_20 });
    return adjustmentsOf(tx, ids, { from: monthStart, to: nextMonthStart });
}

describe('AC-F7a-1.8: a payment belongs to the month it came in', () => {
    it('counts nothing when created, adds when credited and takes out when refunded', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId, userId } = await seedInsightsPrincipal(tx);
            const paymentId = await seedMoneyPayment(tx, {
                subscriptionId,
                status: 'REFUNDED',
                factAt: at('2026-03-30T15:00:00.000Z'),
                receiptAt: at('2026-04-02T15:00:00.000Z'),
                coveredAt: at('2026-04-02T15:00:00.000Z')
            });
            const refundId = await seedMoneyRefund(tx, {
                paymentId,
                amount: 1_000_000,
                createdAt: at('2026-04-28T15:00:00.000Z'),
                executedAt: at('2026-05-05T15:00:00.000Z')
            });

            expect(await creditedIn(tx, '2026-03', [paymentId])).toEqual([]);
            expect(await creditedIn(tx, '2026-04', [paymentId])).toEqual([paymentId]);
            expect(await creditedIn(tx, '2026-05', [paymentId])).toEqual([]);
            expect((await adjustmentsIn(tx, '2026-04', [paymentId])).refunds).toEqual([]);
            expect((await adjustmentsIn(tx, '2026-05', [paymentId])).refunds).toEqual([
                {
                    refundId,
                    eventId: paymentId,
                    source: 'PROVIDER',
                    subscriptionId,
                    addonInstanceId: null,
                    userId,
                    internal: false,
                    amountMinor: 1_000_000,
                    executedAt: at('2026-05-05T15:00:00.000Z'),
                    approximate: false
                }
            ]);
            expect(await readEvent(tx, paymentId)).toEqual({
                id: paymentId,
                source: 'PROVIDER',
                subscriptionId,
                addonInstanceId: null,
                userId,
                internal: false,
                amountMinor: 1_000_000,
                creditedAt: at('2026-04-02T15:00:00.000Z'),
                createdAt: at('2026-03-30T15:00:00.000Z'),
                bucket: 'CREDITED',
                status: 'REFUNDED'
            });
        });
    });

    it('uses the covered period without a receipt, and no date at all without both', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId } = await seedInsightsPrincipal(tx);
            const covered = await seedMoneyPayment(tx, { subscriptionId, coveredAt: APRIL_20 });
            const undated = await seedMoneyPayment(tx, { subscriptionId });
            const pending = await seedMoneyPayment(tx, { subscriptionId, status: 'PENDING' });
            const failed = await seedMoneyPayment(tx, { subscriptionId, status: 'FAILED' });

            const shown = async (id: string) => {
                const event = await readEvent(tx, id);
                return [event?.bucket, event?.creditedAt];
            };
            expect(await shown(covered)).toEqual(['CREDITED', APRIL_20]);
            expect(await shown(undated)).toEqual(['UNDATED', null]);
            expect(await shown(pending)).toEqual(['NOT_CREDITED', null]);
            expect(await shown(failed)).toEqual(['NOT_CREDITED', null]);
        });
    });

    it('credits a duplicate card charge and a one-time add-on through their receipt', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId } = await seedInsightsPrincipal(tx);
            const { instanceId, userId } = await seedOneTimeInstance(tx);
            const pending = { status: 'PENDING' };
            const first = await seedMoneyPayment(tx, { subscriptionId, ...pending });
            const duplicate = await seedMoneyPayment(tx, { subscriptionId, ...pending });
            const addon = await seedMoneyPayment(tx, { addonInstanceId: instanceId, ...pending });
            const now = at('2026-05-02T15:00:00.000Z');
            const outcomes: string[] = [];
            // The real writer opens its own transaction: here it becomes a savepoint of the test's.
            setDb(tx);
            try {
                for (const paymentId of [first, duplicate, addon]) {
                    const credited = await creditPayment(
                        { paymentId, chargeCreatedAt: at('2026-04-10T15:00:00.000Z') },
                        {
                            clock: { now: () => now },
                            coverageNotices: { emitCoverageChanged: async () => {} }
                        }
                    );
                    outcomes.push(credited.coverage);
                }
            } finally {
                setDb(getServiceTestDb());
            }

            expect(outcomes).toEqual(['WRITTEN', 'DUPLICATE_MARKED', 'NOT_APPLICABLE']);
            for (const id of [first, duplicate, addon])
                expect(await readEvent(tx, id)).toMatchObject({
                    bucket: 'CREDITED',
                    creditedAt: now
                });
            expect(await readEvent(tx, addon)).toMatchObject({
                addonInstanceId: instanceId,
                userId
            });
        });
    });

    it('marks as approximate only the refunds dated by migration 0266', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId } = await seedInsightsPrincipal(tx);
            const paymentId = await seedMoneyPayment(tx, { subscriptionId, receiptAt: APRIL_20 });
            const executedAt = at('2026-05-05T15:00:00.000Z');
            const base = { paymentId, amount: 1000, executedAt };
            const backfilled = await seedMoneyRefund(tx, { ...base, createdAt: executedAt });
            const bornExecuted = await seedMoneyRefund(tx, {
                ...base,
                createdAt: executedAt,
                version: 1
            });

            const { refunds } = await adjustmentsOf(tx, [paymentId]);

            expect(
                Object.fromEntries(refunds.map((row) => [row.refundId, row.approximate]))
            ).toEqual({ [backfilled]: true, [bornExecuted]: false });
        });
    });
});

describe('AC-F7a-1.4: the month is the Argentine one', () => {
    it('counts a payment credited on the 31st at 22:30 in the month that ends', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId, userId } = await seedInsightsPrincipal(tx);
            const card = await seedMoneyPayment(tx, {
                subscriptionId,
                receiptAt: at('2026-06-01T01:30:00.000Z')
            });
            const manual = await seedMoneyManualPayment(tx, {
                subscriptionId,
                registeredBy: userId,
                registeredAt: at('2026-06-01T01:30:00.000Z'),
                covers: true
            });

            expect((await creditedIn(tx, '2026-05', [card, manual])).sort()).toEqual(
                [card, manual].sort()
            );
            expect(await creditedIn(tx, '2026-06', [card, manual])).toEqual([]);
        });
    });
});

describe('AC-F7a-1.4: a refund on the edge of a month', () => {
    it('belongs to the month that starts at that instant', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId } = await seedInsightsPrincipal(tx);
            const paymentId = await seedMoneyPayment(tx, {
                subscriptionId,
                status: 'REFUNDED',
                receiptAt: APRIL_20
            });
            await seedMoneyRefund(tx, {
                paymentId,
                amount: 1_000_000,
                executedAt: at('2026-05-01T03:00:00.000Z')
            });

            expect((await adjustmentsIn(tx, '2026-04', [paymentId])).refunds).toEqual([]);
            expect((await adjustmentsIn(tx, '2026-05', [paymentId])).refunds).toHaveLength(1);
        });
    });
});

describe('AC-F7a-1.9: money in review is neither income nor a payment', () => {
    it('keeps a charge held by a mark out, even once refunded', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { instanceId, userId } = await seedOneTimeInstance(tx);
            const held = await seedMoneyPayment(tx, {
                addonInstanceId: instanceId,
                status: 'REFUNDED'
            });
            const hungAt = at('2026-04-11T15:00:00.000Z');
            await seedMoneyMark(tx, {
                addonInstanceId: instanceId,
                reason: 'COBRO_DUPLICADO',
                paymentId: held,
                hungAt
            });
            await seedMoneyRefund(tx, { paymentId: held, amount: 1000, executedAt: APRIL_20 });

            expect(await readEvent(tx, held)).toMatchObject({
                bucket: 'IN_REVIEW',
                creditedAt: hungAt,
                userId
            });
            expect((await adjustmentsOf(tx, [held])).refunds).toEqual([]);
        });
    });

    it('credits an installment that covers a period and reviews a loose transfer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { id: subscriptionId, userId } = await seedInsightsPrincipal(tx, {
                paymentMethod: 'MANUAL'
            });
            const base = { subscriptionId, registeredBy: userId, registeredAt: APRIL_20 };
            const covering = await seedMoneyManualPayment(tx, { ...base, covers: true });
            const loose = await seedMoneyManualPayment(tx, {
                ...base,
                entry: 'UNALLOCATED',
                covers: false
            });
            const awaiting = await seedMoneyManualPayment(tx, {
                ...base,
                status: 'AWAITING',
                covers: false
            });
            const refundId = await seedMoneyRefund(tx, {
                manualPaymentId: covering,
                amount: 5000,
                executedAt: at('2026-05-05T15:00:00.000Z')
            });

            expect(await readEvent(tx, covering)).toMatchObject({
                source: 'MANUAL',
                bucket: 'CREDITED',
                creditedAt: APRIL_20,
                amountMinor: null,
                userId
            });
            expect(await readEvent(tx, loose)).toMatchObject({
                bucket: 'IN_REVIEW',
                creditedAt: APRIL_20,
                amountMinor: null
            });
            expect(await readEvent(tx, awaiting)).toMatchObject({
                bucket: 'NOT_CREDITED',
                creditedAt: null,
                status: 'AWAITING'
            });
            const { refunds } = await adjustmentsOf(tx, [covering]);
            expect(refunds.map((row) => [row.refundId, row.source])).toEqual([
                [refundId, 'MANUAL']
            ]);
        });
    });
});

describe('AC-F7a-1.5: whose money it is', () => {
    it('leaves team accounts out and brings them back marked only on request', async () => {
        await withServiceTestTransaction(async (tx) => {
            const principal = await seedInsightsPrincipal(tx);
            const addon = await seedOneTimeInstance(tx);
            const card = await seedMoneyPayment(tx, {
                subscriptionId: principal.id,
                receiptAt: APRIL_20
            });
            const oneTime = await seedMoneyPayment(tx, {
                addonInstanceId: addon.instanceId,
                receiptAt: APRIL_20
            });
            const manual = await seedMoneyManualPayment(tx, {
                subscriptionId: principal.id,
                registeredBy: principal.userId,
                registeredAt: APRIL_20,
                covers: true
            });
            await seedMoneyRefund(tx, { paymentId: card, amount: 1000, executedAt: APRIL_20 });
            await makeInternal(tx, principal.userId);
            await makeInternal(tx, addon.userId);

            for (const id of [card, oneTime, manual]) {
                expect(await readEvent(tx, id)).toBeUndefined();
                expect(await readEvent(tx, id, true)).toMatchObject({
                    internal: true,
                    bucket: 'CREDITED'
                });
            }
            expect((await adjustmentsOf(tx, [card])).refunds).toEqual([]);
            expect(
                (await adjustmentsOf(tx, [card], { includeInternal: true })).refunds
            ).toHaveLength(1);
        });
    });

    it('counts the money of a tombstone, with nobody to name', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedInsightsPrincipal(tx);
            const tombstones = await tx
                .insert(subscriptions)
                .values([
                    { class: 'LAPIDA', status: 'CANCELLED' },
                    { class: 'LAPIDA', status: 'CANCELLED', userId, vertical: 'accommodation' }
                ])
                .returning({ id: subscriptions.id });

            expect(tombstones).toHaveLength(2);
            for (const { id } of tombstones) {
                const paymentId = await seedMoneyPayment(tx, {
                    subscriptionId: id,
                    receiptAt: APRIL_20
                });
                expect(await readEvent(tx, paymentId)).toMatchObject({
                    userId: null,
                    internal: false,
                    bucket: 'CREDITED'
                });
            }
        });
    });
});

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
            expect((await adjustmentsIn(tx, '2026-07', [paymentId, won])).lostChargebacks).toEqual(
                []
            );
        });
    });

    it('finds the payment of a one-time add-on in the event that opened the mark', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { instanceId, userId } = await seedOneTimeInstance(tx);
            const paymentId = await seedMoneyPayment(tx, {
                addonInstanceId: instanceId,
                receiptAt: APRIL_20
            });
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
                .set({ liftedAt: APRIL_20, liftedBy: userId, chargebackOutcome: 'UPHELD' })
                .where(eq(reconciliationMarks.id, mark.id));

            const { lostChargebacks } = await adjustmentsOf(tx, [paymentId]);
            expect(lostChargebacks).toMatchObject([
                { eventId: paymentId, amountMinor: 1_000_000, lostAt: APRIL_20 }
            ]);
        });
    });
});
