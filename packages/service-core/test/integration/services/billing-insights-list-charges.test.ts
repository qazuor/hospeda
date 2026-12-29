import { eq, payments, subscriptions, users } from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, expect, it } from 'vitest';
import { listCharges } from '../../../src/index.js';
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
const apr = new Date('2026-04-10T15:00:00Z');
const may = new Date('2026-05-10T15:00:00Z');
const june = new Date('2026-06-10T15:00:00Z');

it('paginates deterministic mixed charges and filters the same states and dates it displays', async () => {
    await withServiceTestTransaction(async (executor) => {
        const marker = `charge-${crypto.randomUUID()}`;
        const sub = await seedInsightsPrincipal(executor);
        await executor.update(users).set({ displayName: marker }).where(eq(users.id, sub.userId));
        const actor = {
            id: sub.userId,
            roles: [],
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
        };
        const read = (
            filters: Parameters<typeof listCharges>[0] extends infer T
                ? Omit<T, 'actor' | 'executor'>
                : never = {}
        ) => listCharges({ actor, executor, ...filters });
        const retry = await seedMoneyPayment(executor, {
            subscriptionId: sub.id,
            factAt: may,
            status: 'PENDING'
        });
        await executor
            .update(payments)
            .set({ rejectionObservedAt: may, providerStatusDetail: 'rejected_fixture' })
            .where(eq(payments.id, retry));
        const pending = await seedMoneyPayment(executor, {
            subscriptionId: sub.id,
            factAt: may,
            status: 'PENDING'
        });
        const failed = await seedMoneyPayment(executor, {
            subscriptionId: sub.id,
            factAt: may,
            status: 'FAILED'
        });
        const returned = await seedMoneyPayment(executor, {
            subscriptionId: sub.id,
            factAt: apr,
            receiptAt: may,
            status: 'PARTIALLY_REFUNDED',
            amount: 5000
        });
        await executor
            .update(payments)
            .set({ refundedAmount: 1250 })
            .where(eq(payments.id, returned));
        const [first, second] = await Promise.all([
            read({ q: marker, pageSize: 2 }),
            read({ q: marker, pageSize: 2, page: 2 })
        ]);
        expect(first.total).toBe(4);
        expect(second.total).toBe(4);
        expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(
            [retry, pending, failed, returned].sort().reverse()
        );
        expect(
            (
                await read({
                    q: marker,
                    state: 'RETRYING',
                    from: may,
                    to: june,
                    vertical: VerticalEnum.ACCOMMODATION
                })
            ).items
        ).toMatchObject([
            { id: retry, reasonCode: 'rejected_fixture', amountKind: 'EXPECTED', creditedAt: null }
        ]);
        expect((await read({ q: marker, state: 'PENDING' })).items.map(({ id }) => id)).toEqual([
            pending
        ]);
        expect((await read({ q: marker, state: 'FAILED' })).items.map(({ id }) => id)).toEqual([
            failed
        ]);
        expect(
            (await read({ q: marker, state: 'PARTIALLY_REFUNDED', from: may })).items
        ).toMatchObject([
            {
                id: returned,
                amountMinor: 5000,
                refundedMinor: 1250,
                creditedAt: may,
                amountKind: 'CREDITED',
                method: 'CARD',
                customer: { id: sub.userId, displayName: marker }
            }
        ]);

        const addon = await seedOneTimeInstance(executor);
        const held = await seedMoneyPayment(executor, {
            addonInstanceId: addon.instanceId,
            factAt: apr,
            amount: 2200
        });
        await seedMoneyMark(executor, {
            addonInstanceId: addon.instanceId,
            paymentId: held,
            reason: 'COBRO_DUPLICADO',
            hungAt: may
        });
        const [tombstone] = await executor
            .insert(subscriptions)
            .values({ class: 'LAPIDA', status: 'CANCELLED' })
            .returning({ id: subscriptions.id });
        if (!tombstone) throw new Error('Missing tombstone');
        const ownerless = await seedMoneyPayment(executor, {
            subscriptionId: tombstone.id,
            receiptAt: june
        });
        const mixed = await read({ from: may, pageSize: 100 });
        expect(mixed.items.find(({ id }) => id === ownerless)).toMatchObject({
            customer: null,
            amountKind: 'CREDITED'
        });
        const heldRows = await read({
            from: may,
            to: june,
            inReview: true,
            source: 'PROVIDER',
            vertical: VerticalEnum.ACCOMMODATION
        });
        expect(heldRows.items.find(({ id }) => id === held)).toMatchObject({
            amountMinor: 2200,
            amountKind: 'IN_REVIEW',
            inReview: true,
            creditedAt: null
        });

        const manual = await seedInsightsPrincipal(executor, {
            paymentMethod: 'MANUAL',
            status: 'GRACE_PERIOD',
            amountMinor: 3300
        });
        await executor
            .update(subscriptions)
            .set({ graceStartedAt: may, graceEndsAt: june })
            .where(eq(subscriptions.id, manual.id));
        await executor
            .update(users)
            .set({ displayName: marker })
            .where(eq(users.id, manual.userId));
        const base = { subscriptionId: manual.id, registeredBy: manual.userId, registeredAt: may };
        const installment = await seedMoneyManualPayment(executor, {
            ...base,
            status: 'AWAITING',
            covers: false
        });
        const loose = await seedMoneyManualPayment(executor, {
            ...base,
            entry: 'UNALLOCATED',
            covers: false
        });
        const installments = await read({
            q: marker,
            source: 'MANUAL',
            sort: 'dueAt',
            state: 'MANUAL_AWAITING'
        });
        expect(installments.items).toMatchObject([
            {
                id: installment,
                amountMinor: 3300,
                amountKind: 'EXPECTED',
                dueAt: june,
                periodStart: new Date('2026-04-01T12:00:00Z')
            }
        ]);
        expect((await read({ q: marker, source: 'MANUAL', inReview: true })).items).toMatchObject([
            { id: loose, amountMinor: null, amountKind: 'IN_REVIEW' }
        ]);

        const manualPaid = await seedInsightsPrincipal(executor, {
            paymentMethod: 'MANUAL',
            amountMinor: 6500
        });
        const paid = await seedMoneyManualPayment(executor, {
            subscriptionId: manualPaid.id,
            registeredBy: manualPaid.userId,
            registeredAt: may,
            covers: true
        });
        await seedMoneyRefund(executor, { manualPaymentId: paid, amount: 6500, executedAt: june });
        const refunded = await read({ source: 'MANUAL', state: 'REFUNDED', from: may, to: june });
        expect(refunded.items.find(({ id }) => id === paid)).toMatchObject({
            amountMinor: 6500,
            refundedMinor: 6500,
            state: 'REFUNDED'
        });

        await makeInternal(executor, sub.userId);
        const visible = await read({ q: marker, source: 'PROVIDER', includeInternal: true });
        expect(visible.total).toBe(4);
        expect(visible.items.every(({ internal }) => internal)).toBe(true);
        expect((await read({ q: marker, source: 'PROVIDER' })).items).not.toContainEqual(
            expect.objectContaining({ id: retry })
        );
    });
});
