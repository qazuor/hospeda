import { eq, subscriptionScheduledChanges, subscriptions, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, expect, it } from 'vitest';
import { listSubscribers, summarizeSubscribers } from '../../../src/index.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import {
    seedInsightsDestination,
    seedInsightsPrincipal,
    seedInsightsPromo
} from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedMoneyPayment,
    seedRecurringAddon
} from './support/insights-money-fixtures.js';

afterAll(closeServiceTestPool);
const actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};
const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const clock = { now: () => at(10) };
const base = {
    actor,
    page: 1,
    pageSize: 20,
    includeInternal: false,
    sort: 'nextChargeAt',
    order: 'asc'
} as const;

it('uses the resolved scheduled price, filters, add-on and last credited payment', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        const principal = await seedInsightsPrincipal(executor, { amountMinor: 1000 });
        const target = await seedInsightsDestination(executor, {
            planVersionId: principal.planVersionId,
            amountMinor: 6000,
            cycle: 'semiannual'
        });
        await executor.insert(subscriptionScheduledChanges).values({
            subscriptionId: principal.id,
            targetPlanVersionId: target.planVersionId,
            targetBillingOptionId: target.billingOptionId,
            effectiveAt: at(15)
        });
        await executor
            .update(subscriptions)
            .set({ nextChargeAt: at(15) })
            .where(eq(subscriptions.id, principal.id));
        await seedRecurringAddon(executor, {
            userId: principal.userId,
            vertical: 'accommodation',
            price: 700
        });
        await seedMoneyPayment(executor, {
            subscriptionId: principal.id,
            receiptAt: at(8),
            amount: 900
        });
        await seedMoneyPayment(executor, {
            subscriptionId: principal.id,
            factAt: at(9),
            amount: 300
        });
        const ports = { clock, executor };
        const {
            items: [row]
        } = await listSubscribers(base, ports);
        if (!row?.planId) throw new Error('Missing seeded plan');
        const filters = {
            ...base,
            vertical: 'accommodation',
            situation: 'PAYING',
            planId: row.planId,
            cycle: 'semiannual',
            paymentMethod: 'CARD',
            nextChargeFrom: at(15),
            nextChargeTo: at(15)
        } as const;
        const result = await listSubscribers(filters, ports);
        expect(result.total).toBe(1);
        expect(result.items[0]).toMatchObject({
            subscriptionId: principal.id,
            price: { amountMinor: 6000, cycle: 'semiannual', currency: 'ARS' },
            nextAmountMinor: 6000,
            nextChargeAt: at(15),
            addonsNextAmountMinor: 700,
            lastCharge: { at: at(8), amountMinor: 900, source: 'PROVIDER' }
        });
        for (const mismatch of [
            { vertical: 'experience' },
            { situation: 'GRACE' },
            { planId: crypto.randomUUID() },
            { cycle: 'monthly' },
            { paymentMethod: 'MANUAL' },
            { nextChargeFrom: at(16) },
            { nextChargeTo: at(14) }
        ] as const) {
            expect((await listSubscribers({ ...filters, ...mismatch }, ports)).total).toBe(0);
        }
    });
});

it('keeps nulls last, breaks ties consistently, and reconciles list totals with cards', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        const a = await seedInsightsPrincipal(executor, { amountMinor: 1000 });
        const b = await seedInsightsPrincipal(executor, { amountMinor: 1000 });
        const c = await seedInsightsPrincipal(executor, { amountMinor: 2000 });
        const suspended = await seedInsightsPrincipal(executor, { status: 'SUSPENDED' });
        const unknown = await seedInsightsPrincipal(executor);
        const internal = await seedInsightsPrincipal(executor);
        const email = `Team-${internal.userId}@example.test`;
        await executor.update(users).set({ email }).where(eq(users.id, internal.userId));
        await makeInternal(executor, internal.userId);
        for (const [id, day] of [
            [a.id, 12],
            [b.id, 12],
            [c.id, 13],
            [suspended.id, 11]
        ] as const) {
            await executor
                .update(subscriptions)
                .set({ nextChargeAt: at(day) })
                .where(eq(subscriptions.id, id));
        }
        await executor
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, unknown.id));
        await executor.insert(subscriptions).values({
            userId: unknown.userId,
            vertical: 'accommodation',
            class: 'COMPLEMENTO',
            status: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        await seedInsightsPromo(executor, {
            subscription: c,
            discountKind: 'FIXED',
            value: 500,
            remainingCharges: 2
        });
        const ports = { clock, executor };
        const ties = [a, b].sort((x, y) => x.userId.localeCompare(y.userId)).map(({ id }) => id);
        for (const sort of ['amount', 'nextChargeAt'] as const) {
            for (const order of ['asc', 'desc'] as const) {
                const seen = [];
                for (let page = 1; page <= 5; page++) {
                    const result = await listSubscribers(
                        { ...base, page, pageSize: 1, sort, order },
                        ports
                    );
                    seen.push(result.items[0]?.subscriptionId);
                }
                expect(seen.slice(0, 3)).toEqual(
                    order === 'asc' ? [...ties, c.id] : [c.id, ...ties]
                );
                expect(new Set(seen.slice(3))).toEqual(new Set([null, suspended.id]));
            }
        }
        const unpaid = await listSubscribers({ ...base, situation: 'UNPAID' }, ports);
        expect(unpaid.items[0]).toMatchObject({
            subscriptionId: suspended.id,
            nextChargeAt: null,
            nextAmountMinor: null
        });
        expect(
            (await listSubscribers({ ...base, situation: 'UNPAID', nextChargeFrom: at(10) }, ports))
                .total
        ).toBe(0);
        const summary = await summarizeSubscribers({ actor }, ports);
        expect(summary).toMatchObject({
            distinctPayingCustomers: 3,
            unpricedCount: 1,
            bySituation: { ADDON_ONLY: 1 }
        });
        expect(unpaid.total).toBe(summary.bySituation.UNPAID);
        expect((await listSubscribers(base, ports)).unpricedCount).toBe(1);
        expect((await listSubscribers({ ...base, q: c.id }, ports)).items[0]?.nextAmountMinor).toBe(
            1500
        );
        const token = crypto.randomUUID();
        await executor
            .update(users)
            .set({ displayName: `Pérez ${token}` })
            .where(eq(users.id, a.userId));
        for (const q of [`PEREZ ${token}`, `pérez ${token}`]) {
            expect(
                (await listSubscribers({ ...base, q }, ports)).items.map((i) => i.subscriptionId)
            ).toEqual([a.id]);
        }
        for (const q of [email.toUpperCase(), internal.userId, internal.id]) {
            expect((await listSubscribers({ ...base, q }, ports)).total).toBe(0);
            expect(
                (await listSubscribers({ ...base, q, includeInternal: true }, ports)).items[0]
            ).toMatchObject({ internal: true });
        }
    });
});
