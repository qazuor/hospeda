import { eq, refunds, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, expect, it } from 'vitest';
import { readCollectedMonth } from '../../../src/index.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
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
const march = new Date('2026-03-31T15:00:00Z');
const april = new Date('2026-04-03T15:00:00Z');
const may = new Date('2026-05-04T15:00:00Z');
const june = new Date('2026-06-04T15:00:00Z');
const clock = { now: () => june };

it('credits each side of both Argentine month boundaries exactly once', async () => {
    await withServiceTestTransaction(async (executor) => {
        const card = await seedInsightsPrincipal(executor);
        const actor = {
            id: card.userId,
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
            roles: []
        };
        const read = (month: string) => readCollectedMonth({ actor, month, executor }, { clock });
        const months = ['2026-03', '2026-04', '2026-05'];
        const before = await Promise.all(months.map(read));
        for (const [date, amount] of [
            ['2026-04-01T02:59:59.999Z', 100],
            ['2026-04-01T03:00:00.000Z', 200],
            ['2026-05-01T02:59:59.999Z', 400],
            ['2026-05-01T03:00:00.000Z', 800]
        ] as const) {
            await seedMoneyPayment(executor, {
                subscriptionId: card.id,
                factAt: march,
                receiptAt: new Date(date),
                amount
            });
        }
        const after = await Promise.all(months.map(read));
        expect(after.map((result, i) => result.grossMinor - (before[i]?.grossMinor ?? 0))).toEqual([
            100, 600, 800
        ]);
    });
});

it('reports an open chargeback separately without subtracting it from net', async () => {
    await withServiceTestTransaction(async (executor) => {
        const card = await seedInsightsPrincipal(executor);
        const actor = {
            id: card.userId,
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
            roles: []
        };
        const read = () => readCollectedMonth({ actor, month: '2026-04', executor }, { clock });
        const before = await read();
        const paymentId = await seedMoneyPayment(executor, {
            subscriptionId: card.id,
            receiptAt: april,
            amount: 2700
        });
        await seedMoneyMark(executor, {
            subscriptionId: card.id,
            paymentId,
            reason: 'CONTRACARGO',
            hungAt: may
        });
        expect(await read()).toMatchObject({
            disputedMinor: before.disputedMinor + 2700,
            chargebacksLostMinor: before.chargebacksLostMinor,
            grossMinor: before.grossMinor + 2700,
            netMinor: before.netMinor + 2700
        });
    });
});

it('allocates gross, refunds and losses by their own dates, and segregates review and undated', async () => {
    await withServiceTestTransaction(async (executor) => {
        const card = await seedInsightsPrincipal(executor);
        const actor = {
            id: card.userId,
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
            roles: []
        };
        const read = (month: string) => readCollectedMonth({ actor, month, executor }, { clock });
        const beforeMarch = await read('2026-03');
        const beforeApril = await read('2026-04');
        const beforeMay = await read('2026-05');
        const paymentId = await seedMoneyPayment(executor, {
            subscriptionId: card.id,
            factAt: march,
            receiptAt: april,
            amount: 10_000
        });
        await seedMoneyRefund(executor, {
            paymentId,
            amount: 2500,
            executedAt: april,
            createdAt: april
        });
        await seedMoneyMark(executor, {
            subscriptionId: card.id,
            paymentId,
            reason: 'CONTRACARGO',
            hungAt: april,
            lifted: { at: may, by: card.userId, outcome: 'UPHELD' }
        });
        await seedMoneyRefund(executor, { paymentId, amount: 500, executedAt: june });

        const [tombstone] = await executor
            .insert(subscriptions)
            .values({ class: 'LAPIDA', status: 'CANCELLED' })
            .returning({ id: subscriptions.id });
        if (!tombstone) throw new Error('Missing tombstone');
        const ownerless = await seedMoneyPayment(executor, {
            subscriptionId: tombstone.id,
            receiptAt: april,
            amount: 600
        });
        await seedMoneyRefund(executor, { paymentId: ownerless, amount: 300, executedAt: may });
        await seedMoneyPayment(executor, { subscriptionId: card.id, amount: 400 });
        for (const status of ['FAILED', 'PENDING']) {
            await seedMoneyPayment(executor, {
                subscriptionId: card.id,
                receiptAt: april,
                amount: 800,
                status
            });
        }
        for (const status of ['REQUESTED', 'CONFIRMED', 'FAILED']) {
            await executor
                .insert(refunds)
                .values({ paymentId, amount: 100, reason: 'WITHDRAWAL', status, createdAt: april });
        }

        const internal = await seedInsightsPrincipal(executor);
        await makeInternal(executor, internal.userId);
        const internalPayment = await seedMoneyPayment(executor, {
            subscriptionId: internal.id,
            receiptAt: april
        });
        await seedMoneyRefund(executor, {
            paymentId: internalPayment,
            amount: 900,
            executedAt: april
        });

        const manual = await seedInsightsPrincipal(executor, {
            paymentMethod: 'MANUAL',
            amountMinor: 1500
        });
        const manualBase = {
            subscriptionId: manual.id,
            registeredBy: manual.userId,
            registeredAt: april
        };
        await seedMoneyManualPayment(executor, { ...manualBase, covers: true });
        await seedMoneyManualPayment(executor, {
            ...manualBase,
            covers: false,
            entry: 'UNALLOCATED'
        });
        const unknown = await seedInsightsPrincipal(executor, {
            paymentMethod: 'MANUAL',
            status: 'CANCELLED'
        });
        await executor
            .update(subscriptions)
            .set({ class: 'COMPLEMENTO', planVersionId: null, billingOptionId: null })
            .where(eq(subscriptions.id, unknown.id));
        await seedMoneyManualPayment(executor, {
            ...manualBase,
            subscriptionId: unknown.id,
            covers: true
        });

        const { instanceId } = await seedOneTimeInstance(executor);
        await seedMoneyPayment(executor, {
            addonInstanceId: instanceId,
            receiptAt: april,
            amount: 2000
        });
        const held = await seedMoneyPayment(executor, { addonInstanceId: instanceId, amount: 700 });
        await seedMoneyMark(executor, {
            addonInstanceId: instanceId,
            paymentId: held,
            reason: 'COBRO_DUPLICADO',
            hungAt: april
        });

        const marchResult = await read('2026-03');
        const aprilResult = await read('2026-04');
        const mayResult = await read('2026-05');
        expect(marchResult.grossMinor).toBe(beforeMarch.grossMinor);
        expect(aprilResult).toMatchObject({
            grossMinor: beforeApril.grossMinor + 14_100,
            bySource: {
                subscriptions: beforeApril.bySource.subscriptions + 10_600,
                manual: beforeApril.bySource.manual + 1500,
                oneTimeAddons: beforeApril.bySource.oneTimeAddons + 2000
            },
            refundsMinor: beforeApril.refundsMinor + 2500,
            netMinor: beforeApril.netMinor + 11_600,
            payments: beforeApril.payments + 5,
            withoutAmountCount: beforeApril.withoutAmountCount + 1,
            approximateRefunds: beforeApril.approximateRefunds + 1,
            inReview: {
                count: beforeApril.inReview.count + 2,
                knownMinor: beforeApril.inReview.knownMinor + 700,
                withoutAmountCount: beforeApril.inReview.withoutAmountCount + 1
            }
        });
        expect(mayResult).toMatchObject({
            grossMinor: beforeMay.grossMinor,
            refundsMinor: beforeMay.refundsMinor + 300,
            chargebacksLostMinor: beforeMay.chargebacksLostMinor + 7500,
            netMinor: beforeMay.netMinor - 7800
        });
        for (const result of [marchResult, aprilResult, mayResult]) {
            expect(result.undated).toEqual({
                amountMinor: beforeMarch.undated.amountMinor + 400,
                count: beforeMarch.undated.count + 1
            });
        }
    });
});

it('collects an agreement once under its own source, leaving common money where it was', async () => {
    await withServiceTestTransaction(async (executor) => {
        const card = await seedInsightsPrincipal(executor);
        const actor = {
            id: card.userId,
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
            roles: []
        };
        const read = () => readCollectedMonth({ actor, month: '2026-04', executor }, { clock });
        const before = await read();
        await seedMoneyPayment(executor, {
            subscriptionId: card.id,
            receiptAt: april,
            amount: 100
        });
        const common = await read();
        expect(common.bySource).toEqual({
            ...before.bySource,
            subscriptions: before.bySource.subscriptions + 100
        });

        const lines = [{ vertical: 'accommodation' }, { vertical: 'venue' }] as const;
        const byCard = await seedAgreement({ tx: executor, amountMinor: 4000, lines });
        const byHand = await seedAgreement({
            tx: executor,
            paymentMethod: 'MANUAL',
            amountMinor: 7000,
            lines
        });
        const paid = await seedMoneyPayment(executor, {
            subscriptionId: byCard.payerId,
            receiptAt: april,
            amount: 4000
        });
        const installment = {
            subscriptionId: byHand.payerId,
            registeredBy: byHand.userId,
            registeredAt: april
        };
        await seedMoneyManualPayment(executor, {
            ...installment,
            periodStart: april,
            covers: true
        });
        // Neither an open installment nor a loose transfer is income.
        await seedMoneyManualPayment(executor, {
            ...installment,
            periodStart: may,
            status: 'AWAITING',
            covers: false
        });
        await seedMoneyManualPayment(executor, {
            ...installment,
            periodStart: june,
            entry: 'UNALLOCATED',
            covers: false
        });
        await seedMoneyRefund(executor, { paymentId: paid, amount: 500, executedAt: april });
        const lost = await seedMoneyPayment(executor, {
            subscriptionId: byCard.payerId,
            receiptAt: april,
            amount: 900
        });
        await seedMoneyMark(executor, {
            subscriptionId: byCard.payerId,
            paymentId: lost,
            reason: 'CONTRACARGO',
            hungAt: april,
            lifted: { at: april, by: byCard.userId, outcome: 'UPHELD' }
        });

        const after = await read();
        expect(after.bySource).toEqual({
            ...common.bySource,
            agreements: common.bySource.agreements + 4000 + 900 + 7000
        });
        expect(after.grossMinor).toBe(common.grossMinor + 11_900);
        expect(after.refundsMinor).toBe(common.refundsMinor + 500);
        expect(after.chargebacksLostMinor).toBe(common.chargebacksLostMinor + 900);
        expect(after.netMinor).toBe(common.netMinor + 11_900 - 500 - 900);
        expect(after.payments).toBe(common.payments + 3);
        expect(after.withoutAmountCount).toBe(common.withoutAmountCount);
        expect(after.inReview.count).toBe(common.inReview.count + 1);
    });
});
