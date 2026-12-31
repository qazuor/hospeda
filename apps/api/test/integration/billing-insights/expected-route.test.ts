import { eq, subscriptions } from '@repo/db';
import { InsightsExpectedMonthSchema, InsightsProjectionSchema } from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    seedInsightsPrincipal,
    seedInsightsPromo
} from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import {
    hideCommittedAccounts,
    seedMoneyPayment
} from '../../../../../packages/service-core/test/integration/services/support/insights-money-fixtures';
import {
    createInsightsTestApp,
    insightsClock,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();
const prefix = '/api/v1/admin/billing-insights';

it('returns collected, upcoming, overdue and unknown amounts separately', async () => {
    await withInsightsRows(async (tx) => {
        await hideCommittedAccounts(tx);
        const upcoming = await seedInsightsPrincipal(tx, { amountMinor: 1000 });
        const overdue = await seedInsightsPrincipal(tx, {
            amountMinor: 2000,
            status: 'GRACE_PERIOD'
        });
        const now = insightsClock.now();
        const before = new Date(now.getTime() - 1);
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: now })
            .where(eq(subscriptions.id, upcoming.id));
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: before })
            .where(eq(subscriptions.id, overdue.id));
        await tx.insert(subscriptions).values({
            userId: upcoming.userId,
            vertical: 'accommodation',
            paymentMethod: 'CARD',
            class: 'COMPLEMENTO',
            status: 'ACTIVE',
            nextChargeAt: before
        });
        await seedMoneyPayment(tx, { subscriptionId: upcoming.id, receiptAt: now, amount: 700 });

        const response = await createInsightsTestApp().request(`${prefix}/expected`);
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(InsightsExpectedMonthSchema.parse(data)).toEqual({
            month: '2026-12',
            collectedSubscriptionsMinor: 700,
            upcoming: { amountMinor: 1000, count: 1, unpricedCount: 0 },
            overdue: { amountMinor: 2000, count: 2, unpricedCount: 1 },
            expectedMinor: 3700,
            withoutDateCount: 0
        });
    });
});

it('returns six months, using the discount only twice and counting unscheduled rows', async () => {
    await withInsightsRows(async (tx) => {
        await hideCommittedAccounts(tx);
        const monthly = await seedInsightsPrincipal(tx, { amountMinor: 1000 });
        await seedInsightsPrincipal(tx);
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: insightsClock.now() })
            .where(eq(subscriptions.id, monthly.id));
        await seedInsightsPromo(tx, {
            subscription: monthly,
            discountKind: 'FIXED',
            value: 300,
            remainingCharges: 2
        });

        const response = await createInsightsTestApp().request(`${prefix}/projection`);
        expect(response.status).toBe(200);
        const { data } = await response.json();
        const result = InsightsProjectionSchema.parse(data);
        expect(result.unscheduledCount).toBe(1);
        expect(result.unpricedCount).toBe(0);
        expect(result.months.map(({ month }) => month)).toEqual([
            '2026-12',
            '2027-01',
            '2027-02',
            '2027-03',
            '2027-04',
            '2027-05'
        ]);
        expect(result.months.map(({ amountMinor, charges }) => [amountMinor, charges])).toEqual([
            [700, 1],
            [700, 1],
            [1000, 1],
            [1000, 1],
            [1000, 1],
            [1000, 1]
        ]);
    });
});
