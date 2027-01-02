import { eq, payments, subscriptions, users } from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, expect, it } from 'vitest';
import { listCharges } from '../../../src/index.js';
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
        // The database is shared: without the upper bound, rows committed by other files fill the page.
        const mixed = await read({
            from: june,
            to: new Date(june.getTime() + 1),
            pageSize: 100
        });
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

it('exposes and queries due dates only for open installments of the same subscription', async () => {
    await withServiceTestTransaction(async (executor) => {
        const manual = await seedInsightsPrincipal(executor, {
            paymentMethod: 'MANUAL',
            status: 'GRACE_PERIOD'
        });
        const q = `charge-${crypto.randomUUID()}`;
        await executor.update(users).set({ displayName: q }).where(eq(users.id, manual.userId));
        await executor
            .update(subscriptions)
            .set({ graceStartedAt: may, graceEndsAt: june })
            .where(eq(subscriptions.id, manual.id));
        const base = { subscriptionId: manual.id, registeredBy: manual.userId };
        const inDueWindow = new Date('2026-06-11T15:00:00Z');
        const paid = await seedMoneyManualPayment(executor, {
            ...base,
            covers: true,
            registeredAt: inDueWindow,
            createdAt: apr
        });
        const loose = await seedMoneyManualPayment(executor, {
            ...base,
            covers: false,
            entry: 'UNALLOCATED',
            registeredAt: may,
            createdAt: may
        });
        const open = await seedMoneyManualPayment(executor, {
            ...base,
            covers: false,
            status: 'AWAITING',
            registeredAt: may,
            createdAt: apr,
            periodStart: new Date('2026-06-01T12:00:00Z')
        });
        const actor = {
            id: manual.userId,
            roles: [],
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
        };
        const read = (filters: Omit<Parameters<typeof listCharges>[0], 'actor' | 'executor'>) =>
            listCharges({ actor, executor, q, source: 'MANUAL', ...filters });

        const sorted = await read({ sort: 'dueAt' });
        expect(Object.fromEntries(sorted.items.map(({ id, dueAt }) => [id, dueAt]))).toEqual({
            [open]: june,
            [paid]: null,
            [loose]: null
        });
        expect(sorted.items.map(({ id }) => id)).toEqual([open, paid, loose]);
        expect((await read({ sort: 'dueAt', pageSize: 1 })).items.map(({ id }) => id)).toEqual([
            open
        ]);
        const range = { from: june, to: new Date('2026-06-12T15:00:00Z') };
        const byDueAt = await read({ sort: 'dueAt', ...range });
        expect(byDueAt.total).toBe(1);
        expect(byDueAt.items.map(({ id }) => id)).toEqual([open]);
        expect((await read(range)).items.map(({ id }) => id)).toEqual([paid]);

        const filtered = await read({ state: 'MANUAL_AWAITING' });
        expect(filtered.total).toBe(1);
        expect(filtered.items.map(({ id }) => id)).toEqual([open]);
    });
});

it('lists upheld chargebacks as CHARGED_BACK for subscriptions and one-time add-ons', async () => {
    await withServiceTestTransaction(async (executor) => {
        const sub = await seedInsightsPrincipal(executor);
        const { instanceId, userId: ownerId } = await seedOneTimeInstance(executor);
        const q = `charge-${crypto.randomUUID()}`;
        for (const id of [sub.userId, ownerId]) {
            await executor.update(users).set({ displayName: q }).where(eq(users.id, id));
        }
        const ids = [];
        for (const subject of [{ subscriptionId: sub.id }, { addonInstanceId: instanceId }]) {
            const paymentId = await seedMoneyPayment(executor, { ...subject, receiptAt: may });
            await seedMoneyMark(executor, {
                ...subject,
                paymentId,
                reason: 'CONTRACARGO',
                hungAt: may,
                lifted: { at: june, by: sub.userId, outcome: 'UPHELD' }
            });
            ids.push(paymentId);
        }
        const paid = await seedMoneyPayment(executor, { subscriptionId: sub.id, receiptAt: apr });
        const actor = {
            id: sub.userId,
            roles: [],
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
        };
        const list = await listCharges({ actor, executor, q });
        expect(list.items.find(({ id }) => id === paid)?.state).toBe('PAID');
        for (const id of ids) {
            expect(list.items.find((item) => item.id === id)?.state).toBe('CHARGED_BACK');
        }
        const filtered = await listCharges({ actor, executor, q, state: 'CHARGED_BACK' });
        expect(filtered.total).toBe(2);
        expect(filtered.items.map(({ id }) => id).sort()).toEqual(ids.sort());
    });
});

it('shows an agreement charge once, under its concept and every vertical it includes', async () => {
    await withServiceTestTransaction(async (executor) => {
        const marker = `agreement-${crypto.randomUUID()}`;
        const agreement = await seedAgreement({
            tx: executor,
            amountMinor: 4000,
            lines: [{ vertical: 'accommodation' }, { vertical: 'venue' }]
        });
        await executor
            .update(users)
            .set({ displayName: marker })
            .where(eq(users.id, agreement.userId));
        const common = await seedInsightsPrincipal(executor);
        await executor
            .update(users)
            .set({ displayName: `${marker}-common` })
            .where(eq(users.id, common.userId));
        const actor = {
            id: agreement.userId,
            roles: [],
            permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
        };
        const first = await seedMoneyPayment(executor, {
            subscriptionId: agreement.payerId,
            factAt: may,
            receiptAt: may,
            amount: 4000
        });
        const second = await seedMoneyPayment(executor, {
            subscriptionId: agreement.payerId,
            factAt: apr,
            receiptAt: apr,
            amount: 4000
        });
        const plain = await seedMoneyPayment(executor, {
            subscriptionId: common.id,
            factAt: may,
            receiptAt: may,
            amount: 100
        });
        // Another customer's agreement, with no vertical in common.
        const other = await seedAgreement({
            tx: executor,
            amountMinor: 7000,
            lines: [{ vertical: 'experience' }, { vertical: 'partner' }]
        });
        await executor
            .update(users)
            .set({ displayName: `${marker}-other` })
            .where(eq(users.id, other.userId));
        const foreign = await seedMoneyPayment(executor, {
            subscriptionId: other.payerId,
            factAt: may,
            receiptAt: may,
            amount: 7000
        });
        const read = (filters: Partial<Parameters<typeof listCharges>[0]>) =>
            listCharges({ actor, executor, q: marker, ...filters });

        for (const vertical of [VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE]) {
            const pages = await Promise.all(
                [1, 2].map((page) => read({ concept: 'AGREEMENT', vertical, page, pageSize: 1 }))
            );
            expect(pages.map(({ total }) => total)).toEqual([2, 2]);
            expect(pages.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([
                first,
                second
            ]);
            expect(pages[0]?.items[0]).toMatchObject({
                amountMinor: 4000,
                amountKind: 'CREDITED',
                agreementId: agreement.agreementId,
                subscriptionId: agreement.payerId,
                vertical: null
            });
        }
        const experience = await read({ vertical: VerticalEnum.EXPERIENCE });
        expect(experience.total).toBe(1);
        expect(experience.items.map(({ id }) => id)).toEqual([foreign]);
        expect((await read({ vertical: VerticalEnum.TOURIST })).total).toBe(0);
        expect((await read({ concept: 'AGREEMENT' })).total).toBe(3);
        const accommodation = await read({ vertical: VerticalEnum.ACCOMMODATION });
        expect(accommodation.total).toBe(3);
        expect(accommodation.items.find(({ id }) => id === plain)).toMatchObject({
            agreementId: null,
            vertical: 'accommodation',
            amountMinor: 100
        });
    });
});
