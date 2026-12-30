import { eq, getDb, setDb, subscriptions, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, expect, it } from 'vitest';
import { listUnpaid, readExpectedMonth } from '../../../src/index.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedInsightsPrincipal } from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedMoneyMark,
    seedMoneyPayment,
    seedRecurringAddon
} from './support/insights-money-fixtures.js';

afterAll(closeServiceTestPool);
const actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};
const now = new Date('2026-11-15T15:00:00Z');
const clock = { now: () => now };

it('matches the expected month overdue count and amount, and preserves dates, causes and ordering', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        const active = await seedInsightsPrincipal(executor, { amountMinor: 1000 });
        const grace = await seedInsightsPrincipal(executor, {
            status: 'GRACE_PERIOD',
            amountMinor: 2000
        });
        const suspended = await seedInsightsPrincipal(executor, {
            status: 'SUSPENDED',
            amountMinor: 3000
        });
        const undated = await seedInsightsPrincipal(executor, { status: 'SUSPENDED' });
        const upcoming = await seedInsightsPrincipal(executor);
        const addon = await seedRecurringAddon(executor, {
            userId: active.userId,
            vertical: 'experience',
            price: 500
        });
        const [unknown] = await executor
            .insert(subscriptions)
            .values({
                userId: active.userId,
                vertical: 'accommodation',
                class: 'COMPLEMENTO',
                status: 'ACTIVE',
                paymentMethod: 'CARD'
            })
            .returning({ id: subscriptions.id });
        if (!unknown) throw new Error('Missing unknown-price fixture');
        const due = new Date('2026-11-12T15:00:00Z');
        const graceStartedAt = new Date('2026-11-13T15:00:00Z');
        const graceEndsAt = new Date('2026-11-20T15:00:00Z');
        for (const { id } of [active, grace, suspended, unknown, { id: addon }]) {
            await executor
                .update(subscriptions)
                .set({ nextChargeAt: due })
                .where(eq(subscriptions.id, id));
        }
        for (const { id } of [grace, suspended]) {
            await executor
                .update(subscriptions)
                .set({ graceStartedAt, graceEndsAt })
                .where(eq(subscriptions.id, id));
        }
        await executor
            .update(subscriptions)
            .set({ nextChargeAt: now })
            .where(eq(subscriptions.id, upcoming.id));
        const paymentId = await seedMoneyPayment(executor, {
            subscriptionId: suspended.id,
            receiptAt: due,
            amount: 3000
        });
        await seedMoneyMark(executor, {
            subscriptionId: suspended.id,
            paymentId,
            reason: 'CONTRACARGO',
            hungAt: due,
            lifted: { at: graceStartedAt, by: suspended.userId, outcome: 'UPHELD' }
        });

        const list = (query: Parameters<typeof listUnpaid>[0]) =>
            listUnpaid({ ...query, actor }, { clock, executor });
        const db = getDb();
        setDb(executor);
        try {
            const overdue = await list({ state: 'overdue' });
            const expected = await readExpectedMonth({ actor }, { clock });
            expect(expected.overdue).toEqual({ count: 4, amountMinor: 3500, unpricedCount: 1 });
            expect(overdue.total).toBe(expected.overdue.count);
            expect(overdue.items.reduce((sum, item) => sum + (item.amountMinor ?? 0), 0)).toBe(
                expected.overdue.amountMinor
            );
            expect(overdue.items.find(({ id }) => id === unknown.id)).toMatchObject({
                amountMinor: null,
                state: 'overdue',
                since: due
            });
            expect(overdue.items.find(({ id }) => id === addon)).toMatchObject({
                amountMinor: 500,
                cause: 'ARREARS'
            });
            expect(overdue.items.find(({ id }) => id === active.id)).toMatchObject({
                planId: expect.any(String),
                plan: expect.any(String),
                customer: { id: active.userId }
            });
            expect((await list({ state: 'grace' })).items).toMatchObject([
                { id: grace.id, since: graceStartedAt, suspendsAt: graceEndsAt }
            ]);
            expect((await list({ state: 'suspended' })).items).toMatchObject([
                { id: suspended.id, since: graceStartedAt, suspendsAt: null, cause: 'CHARGEBACK' },
                { id: undated.id, since: null, suspendsAt: null, cause: 'ARREARS' }
            ]);
            expect((await list({})).items.map(({ id }) => id)).toEqual([
                ...[active.id, addon, unknown.id].sort(),
                grace.id,
                suspended.id,
                undated.id
            ]);
        } finally {
            setDb(db);
        }
    });
});

it('includes marked internal customers in search and pagination only when requested', async () => {
    await withServiceTestTransaction(async (executor) => {
        const q = crypto.randomUUID();
        const internal = await seedInsightsPrincipal(executor, { status: 'GRACE_PERIOD' });
        const external = await seedInsightsPrincipal(executor, { status: 'GRACE_PERIOD' });
        for (const { userId } of [internal, external]) {
            await executor.update(users).set({ displayName: q }).where(eq(users.id, userId));
        }
        await makeInternal(executor, internal.userId);
        const ports = { clock, executor };
        const visible = await listUnpaid({ actor, q }, ports);
        expect(visible.total).toBe(1);
        expect(visible.items).toMatchObject([{ id: external.id, customer: { internal: false } }]);
        const results = await Promise.all(
            [1, 2].map((page) =>
                listUnpaid({ actor, q, includeInternal: true, page, pageSize: 1 }, ports)
            )
        );
        expect(results.map(({ total }) => total)).toEqual([2, 2]);
        expect(results.map(({ items }) => items[0])).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    id: internal.id,
                    customer: expect.objectContaining({ internal: true })
                }),
                expect.objectContaining({
                    id: external.id,
                    customer: expect.objectContaining({ internal: false })
                })
            ])
        );
        expect(
            await listUnpaid({ actor, q, includeInternal: true, page: 3, pageSize: 1 }, ports)
        ).toEqual({ items: [], total: 2 });
    });
});
