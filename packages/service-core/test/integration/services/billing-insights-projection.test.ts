import { eq, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, expect, it } from 'vitest';
import { readChargeProjection } from '../../../src/index.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedDecrease, seedUncoveredInstallment } from './support/agreement-insights-fixtures.js';
import { seedInsightsPrincipal, seedInsightsPromo } from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedCourtesy,
    seedRecurringAddon
} from './support/insights-money-fixtures.js';

afterAll(closeServiceTestPool);
const now = new Date('2026-10-15T15:00:00Z');
const scheduled = new Date('2026-10-20T15:00:00Z');
const actor = {
    id: crypto.randomUUID(),
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    roles: []
};

it('projects only eligible rows, their actual cycles and their remaining discounts', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        const setNextCharge = (id: string, nextChargeAt = scheduled) =>
            executor.update(subscriptions).set({ nextChargeAt }).where(eq(subscriptions.id, id));

        const monthly = await seedInsightsPrincipal(executor, { amountMinor: 1001 });
        await setNextCharge(monthly.id, new Date('2026-08-10T15:00:00Z'));
        await seedInsightsPromo(executor, {
            subscription: monthly,
            discountKind: 'FIXED',
            value: 500,
            remainingCharges: 2
        });
        const quarterly = await seedInsightsPrincipal(executor, {
            amountMinor: 2500,
            cycle: 'quarterly',
            status: 'GRACE_PERIOD'
        });
        // December/March in UTC, November/February in Argentina.
        await setNextCharge(quarterly.id, new Date('2026-12-01T02:59:59.999Z'));
        const addon = await seedRecurringAddon(executor, {
            userId: monthly.userId,
            vertical: 'experience',
            price: 300,
            cycle: 'annual'
        });
        await setNextCharge(addon);

        for (const status of ['PAUSED', 'SUSPENDED', 'CANCELLED', 'CANCEL_SCHEDULED']) {
            const excluded = await seedInsightsPrincipal(executor, { status });
            await setNextCharge(excluded.id);
        }
        const courtesy = await seedInsightsPrincipal(executor, { status: 'PAUSED' });
        await setNextCharge(courtesy.id);
        await seedCourtesy(executor, {
            userId: courtesy.userId,
            subscriptionId: courtesy.id,
            endsAt: new Date('2026-11-01T15:00:00Z')
        });
        const internal = await seedInsightsPrincipal(executor);
        await setNextCharge(internal.id);
        await makeInternal(executor, internal.userId);

        await executor.insert(subscriptions).values({
            userId: monthly.userId,
            vertical: 'accommodation',
            paymentMethod: 'CARD',
            class: 'COMPLEMENTO',
            status: 'ACTIVE',
            nextChargeAt: scheduled
        });
        const outside = await seedInsightsPrincipal(executor, { cycle: 'annual' });
        await setNextCharge(outside.id, new Date('2027-04-01T03:00:00Z'));

        expect(
            await readChargeProjection({ actor, executor }, { clock: { now: () => now } })
        ).toMatchObject({
            unpricedCount: 1,
            months: [
                { month: '2026-10', amountMinor: 801, charges: 2 },
                { month: '2026-11', amountMinor: 3001, charges: 2 },
                { month: '2026-12', amountMinor: 1001, charges: 1 },
                { month: '2027-01', amountMinor: 1001, charges: 1 },
                { month: '2027-02', amountMinor: 3501, charges: 2 },
                { month: '2027-03', amountMinor: 1001, charges: 1 }
            ]
        });
    });
});

it('counts eligible subscriptions with no next charge date separately from unknown prices', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        await seedInsightsPrincipal(executor);
        await seedInsightsPrincipal(executor, { status: 'GRACE_PERIOD' });
        await seedInsightsPrincipal(executor, { status: 'CANCELLED' });
        const internal = await seedInsightsPrincipal(executor);
        await makeInternal(executor, internal.userId);

        const result = await readChargeProjection(
            { actor, executor },
            { clock: { now: () => now } }
        );
        expect(result).toMatchObject({ unscheduledCount: 2, unpricedCount: 0 });
        expect(result.months.map(({ charges, amountMinor }) => [charges, amountMinor])).toEqual(
            Array.from({ length: 6 }, () => [0, 0])
        );
    });
});

const lines = [{ vertical: 'accommodation' }, { vertical: 'venue' }] as const;

it('projects a MANUAL agreement on its calendar and each installment at its price', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        const monthly = await seedAgreement({
            tx: executor,
            paymentMethod: 'MANUAL',
            amountMinor: 9000,
            lines
        });
        await seedDecrease(executor, {
            payerId: monthly.payerId,
            versionId: monthly.versionId,
            amountMinor: 6000,
            activatedAt: new Date('2026-10-05T12:00:00Z')
        });
        // December 20 in the market: the next installment is February 1st, not January 20.
        const annual = await seedAgreement({
            tx: executor,
            paymentMethod: 'MANUAL',
            cycle: 'annual',
            amountMinor: 120_000,
            lines
        });
        const late = await seedAgreement({
            tx: executor,
            paymentMethod: 'MANUAL',
            amountMinor: 100,
            lines
        });
        for (const [id, nextChargeAt] of [
            [monthly.payerId, '2026-10-01T03:00:00Z'],
            [annual.payerId, '2027-03-01T03:00:00Z'],
            [late.payerId, '2026-12-20T15:00:00Z']
        ] as const)
            await executor
                .update(subscriptions)
                .set({ nextChargeAt: new Date(nextChargeAt) })
                .where(eq(subscriptions.id, id));

        const projection = await readChargeProjection(
            { actor, executor },
            { clock: { now: () => now } }
        );

        expect(projection).toMatchObject({
            unpricedCount: 0,
            unscheduledCount: 0,
            months: [
                { month: '2026-10', amountMinor: 9000, charges: 1 },
                { month: '2026-11', amountMinor: 6000, charges: 1 },
                { month: '2026-12', amountMinor: 6100, charges: 2 },
                { month: '2027-01', amountMinor: 6000, charges: 1 },
                { month: '2027-02', amountMinor: 6100, charges: 2 },
                { month: '2027-03', amountMinor: 126_100, charges: 3 }
            ]
        });
    });
});

it('counts a payer without a date once and its children never', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        await seedAgreement({ tx: executor, lines });

        expect(
            await readChargeProjection({ actor, executor }, { clock: { now: () => now } })
        ).toMatchObject({ unscheduledCount: 1, unpricedCount: 0 });
    });
});

it('leaves an open installment no single version covers unpriced, never at the current price', async () => {
    await withServiceTestTransaction(async (executor) => {
        await hideCommittedAccounts(executor);
        const agreement = await seedAgreement({
            tx: executor,
            paymentMethod: 'MANUAL',
            amountMinor: 9000,
            lines
        });
        await seedUncoveredInstallment(executor, {
            ...agreement,
            periodStart: new Date('2026-10-01T03:00:00Z')
        });

        const { months, unpricedCount } = await readChargeProjection(
            { actor, executor },
            { clock: { now: () => now } }
        );

        expect(unpricedCount).toBeGreaterThan(0);
        expect(months[0]).toMatchObject({ month: '2026-10', amountMinor: 0 });
    });
});
