import { eq, setDb, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, expect, it, vi } from 'vitest';
import { readExpectedMonth } from '../../../src/index.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import { seedDecrease, seedUncoveredInstallment } from './support/agreement-insights-fixtures.js';
import { seedInsightsPrincipal } from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    seedMoneyPayment,
    seedOneTimeInstance
} from './support/insights-money-fixtures.js';

const unpricedIds = vi.hoisted(() => new Set<string>());

// The schema does not let a plan be without a price: agreements will bring the first ones.
vi.mock('../../../src/services/billing/insights/price-subscriptions.js', async (original) => {
    const module =
        await original<
            typeof import('../../../src/services/billing/insights/price-subscriptions.js')
        >();
    return {
        ...module,
        priceSubscriptions: async (input: Parameters<typeof module.priceSubscriptions>[0]) => {
            const prices = new Map(await module.priceSubscriptions(input));
            for (const id of unpricedIds)
                prices.set(id, { kind: 'UNPRICED', reason: 'UNKNOWN_KIND' });
            return prices;
        }
    };
});

afterAll(closeServiceTestPool);

it('counts current, overdue and undated subscription charges from the effective population', async () => {
    await withServiceTestTransaction(async (tx) => {
        const db = getServiceTestDb();
        await hideCommittedAccounts(tx);
        const now = new Date('2026-04-01T03:00:00Z');
        const old = await seedInsightsPrincipal(tx, { amountMinor: 111 });
        const replacement = await seedInsightsPrincipal(tx, { amountMinor: 250 });
        const overdue = await seedInsightsPrincipal(tx, {
            amountMinor: 350,
            status: 'GRACE_PERIOD'
        });
        const unpriced = await seedInsightsPrincipal(tx);
        const annual = await seedInsightsPrincipal(tx, { cycle: 'annual', amountMinor: 12_000 });
        const cancelled = await seedInsightsPrincipal(tx, { status: 'CANCEL_SCHEDULED' });
        await seedInsightsPrincipal(tx);
        const before = new Date(now.getTime() - 1);
        for (const id of [old.id, overdue.id, unpriced.id, cancelled.id]) {
            await tx
                .update(subscriptions)
                .set({ nextChargeAt: before })
                .where(eq(subscriptions.id, id));
        }
        unpricedIds.add(unpriced.id);
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: new Date('2026-05-01T03:00:00Z') })
            .where(eq(subscriptions.id, annual.id));
        await tx
            .update(subscriptions)
            .set({ userId: old.userId, succeedsId: old.id, nextChargeAt: now })
            .where(eq(subscriptions.id, replacement.id));
        await seedMoneyPayment(tx, { subscriptionId: replacement.id, receiptAt: now, amount: 700 });
        await seedMoneyPayment(tx, {
            subscriptionId: replacement.id,
            receiptAt: before,
            amount: 800
        });
        const addon = await seedOneTimeInstance(tx);
        await seedMoneyPayment(tx, {
            addonInstanceId: addon.instanceId,
            receiptAt: now,
            amount: 900
        });

        setDb(tx);
        try {
            const actor = {
                id: old.userId,
                roles: [],
                permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
            };
            expect(await readExpectedMonth({ actor }, { clock: { now: () => now } })).toEqual({
                month: '2026-04',
                collectedSubscriptionsMinor: 700,
                upcoming: { amountMinor: 250, count: 1, unpricedCount: 0 },
                overdue: { amountMinor: 350, count: 2, unpricedCount: 1 },
                expectedMinor: 1300,
                withoutDateCount: 1
            });
        } finally {
            setDb(db);
        }
    });
});

it('expects an agreement once: collected, upcoming, and an open installment at its price', async () => {
    await withServiceTestTransaction(async (tx) => {
        const db = getServiceTestDb();
        await hideCommittedAccounts(tx);
        const now = new Date('2026-10-10T15:00:00Z');
        const opened = new Date('2026-10-01T03:00:00Z');
        const lines = [{ vertical: 'accommodation' }, { vertical: 'venue' }] as const;
        const card = await seedAgreement({ tx, amountMinor: 4000, lines });
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: new Date('2026-10-20T15:00:00Z') })
            .where(eq(subscriptions.id, card.payerId));
        const byHand = await seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            amountMinor: 9000,
            lines
        });
        await seedDecrease(tx, {
            payerId: byHand.payerId,
            versionId: byHand.versionId,
            amountMinor: 6000,
            activatedAt: new Date('2026-10-05T12:00:00Z')
        });
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: opened })
            .where(eq(subscriptions.id, byHand.payerId));
        // A card payer is charged by the provider: overdue or not, it expects the price in force.
        const late = await seedAgreement({ tx, amountMinor: 3000, lines });
        await seedDecrease(tx, {
            payerId: late.payerId,
            versionId: late.versionId,
            amountMinor: 2000,
            activatedAt: new Date('2026-10-05T12:00:00Z')
        });
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: opened })
            .where(eq(subscriptions.id, late.payerId));
        await seedMoneyPayment(tx, {
            subscriptionId: card.payerId,
            receiptAt: opened,
            amount: 4000
        });

        setDb(tx);
        try {
            const actor = {
                id: card.userId,
                permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
                roles: []
            };
            const result = await readExpectedMonth({ actor }, { clock: { now: () => now } });
            expect(result).toMatchObject({
                collectedSubscriptionsMinor: 4000,
                upcoming: { amountMinor: 4000, count: 1, unpricedCount: 0 },
                overdue: { amountMinor: 11_000, count: 2, unpricedCount: 0 },
                expectedMinor: 19_000,
                withoutDateCount: 0
            });
        } finally {
            setDb(db);
        }
    });
});

it('counts an open installment no single version covers as unpriced, never at the current price', async () => {
    await withServiceTestTransaction(async (tx) => {
        const db = getServiceTestDb();
        await hideCommittedAccounts(tx);
        const agreement = await seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            amountMinor: 9000,
            lines: [{ vertical: 'accommodation' }, { vertical: 'venue' }]
        });
        await seedUncoveredInstallment(tx, {
            ...agreement,
            periodStart: new Date('2026-10-01T03:00:00Z')
        });

        setDb(tx);
        try {
            const actor = {
                id: agreement.userId,
                permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
                roles: []
            };
            const result = await readExpectedMonth(
                { actor },
                { clock: { now: () => new Date('2026-10-10T15:00:00Z') } }
            );
            expect(result).toMatchObject({
                overdue: { amountMinor: 0, count: 1, unpricedCount: 1 },
                expectedMinor: 0
            });
        } finally {
            setDb(db);
        }
    });
});
