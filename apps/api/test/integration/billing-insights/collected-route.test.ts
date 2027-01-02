import { InsightsCollectedMonthSchema } from '@repo/schemas';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import {
    seedMoneyManualPayment,
    seedMoneyMark,
    seedMoneyPayment,
    seedMoneyRefund,
    seedOneTimeInstance
} from '../../../../../packages/service-core/test/integration/services/support/insights-money-fixtures';
import { injectClock } from '../../../src/utils/clock';
import {
    createInsightsTestApp,
    insightsClock,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();
const path = '/api/v1/admin/billing-insights/collected';

it.each(['2026-13', '2026-1', '2027-01'])('rejects month %s', async (month) => {
    const response = await createInsightsTestApp().request(`${path}?month=${month}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
});

it('returns distinct sources, refunds and chargeback losses', async () => {
    await withInsightsRows(async (tx) => {
        const app = createInsightsTestApp();
        const read = async () => {
            const response = await app.request(`${path}?month=2026-05`);
            expect(response.status).toBe(200);
            return InsightsCollectedMonthSchema.parse((await response.json()).data);
        };
        const before = await read();
        const card = await seedInsightsPrincipal(tx);
        const manual = await seedInsightsPrincipal(tx, {
            amountMinor: 450,
            paymentMethod: 'MANUAL'
        });
        const addon = await seedOneTimeInstance(tx);
        const at = new Date('2026-05-01T03:00:00Z');
        const paymentId = await seedMoneyPayment(tx, {
            subscriptionId: card.id,
            amount: 800,
            receiptAt: at
        });
        await seedMoneyPayment(tx, {
            addonInstanceId: addon.instanceId,
            amount: 300,
            receiptAt: at
        });
        await seedMoneyManualPayment(tx, {
            subscriptionId: manual.id,
            registeredBy: manual.userId,
            registeredAt: at,
            periodStart: at,
            covers: true
        });
        await seedMoneyRefund(tx, { paymentId, amount: 200, executedAt: at });
        await seedMoneyMark(tx, {
            paymentId,
            subscriptionId: card.id,
            reason: 'CONTRACARGO',
            hungAt: at,
            lifted: { at: new Date(at.getTime() + 1000), by: card.userId, outcome: 'UPHELD' }
        });
        expect(await read()).toMatchObject({
            bySource: {
                subscriptions: before.bySource.subscriptions + 800,
                manual: before.bySource.manual + 450,
                oneTimeAddons: before.bySource.oneTimeAddons + 300,
                agreements: before.bySource.agreements
            },
            payments: before.payments + 3,
            grossMinor: before.grossMinor + 1550,
            refundsMinor: before.refundsMinor + 200,
            chargebacksLostMinor: before.chargebacksLostMinor + 600,
            netMinor: before.netMinor + 750
        });
    });
});

it.each([
    ['2026-12-01T02:59:59.999Z', '2026-11'],
    ['2026-12-01T03:00:00.000Z', '2026-12']
])('defaults to the Argentine month at %s', async (instant, month) => {
    injectClock({ clock: { now: () => new Date(instant) } });
    try {
        const response = await createInsightsTestApp().request(path);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ data: { month } });
    } finally {
        injectClock({ clock: insightsClock });
    }
});
