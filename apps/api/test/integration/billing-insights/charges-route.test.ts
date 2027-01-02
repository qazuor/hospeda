import { eq, users } from '@repo/db';
import { InsightsChargeSchema } from '@repo/schemas';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import {
    seedMoneyManualPayment,
    seedMoneyPayment,
    seedOneTimeInstance
} from '../../../../../packages/service-core/test/integration/services/support/insights-money-fixtures';
import {
    createInsightsTestApp,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();
const path = '/api/v1/admin/billing-insights/charges';

it.each([
    'from=2026-02-30',
    'from=2026-05-02&to=2026-05-01',
    'pageSize=101',
    'state=nope'
])('rejects %s', async (query) => {
    expect((await createInsightsTestApp().request(`${path}?${query}`)).status).toBe(400);
});

it('paginates mixed charges in Argentine days and preserves ISO dates and unknown amounts', async () => {
    await withInsightsRows(async (tx) => {
        const sub = await seedInsightsPrincipal(tx);
        const addon = await seedOneTimeInstance(tx);
        const marker = `charges-${crypto.randomUUID()}`;
        for (const id of [sub.userId, addon.userId]) {
            await tx.update(users).set({ displayName: marker }).where(eq(users.id, id));
        }
        const edge = new Date('2026-05-01T03:00:00.000Z');
        const card = await seedMoneyPayment(tx, { subscriptionId: sub.id, receiptAt: edge });
        const oneTime = await seedMoneyPayment(tx, {
            addonInstanceId: addon.instanceId,
            receiptAt: new Date('2026-05-01T04:00:00Z')
        });
        await seedMoneyPayment(tx, {
            subscriptionId: sub.id,
            receiptAt: new Date(edge.getTime() - 1)
        });
        // The first instant of the next Argentine day is outside an inclusive `to`.
        await seedMoneyPayment(tx, {
            subscriptionId: sub.id,
            receiptAt: new Date('2026-05-02T03:00:00.000Z')
        });
        const manual = await seedMoneyManualPayment(tx, {
            subscriptionId: sub.id,
            registeredBy: sub.userId,
            registeredAt: edge,
            createdAt: new Date('2026-05-02T02:59:59.999Z'),
            status: 'AWAITING',
            entry: 'UNALLOCATED',
            covers: false
        });
        const app = createInsightsTestApp();
        const read = async (query: string) => {
            const response = await app.request(
                `${path}?q=${marker}&from=2026-05-01&to=2026-05-01&${query}`
            );
            expect(response.status).toBe(200);
            const { data } = await response.json();
            return {
                items: InsightsChargeSchema.array().parse(data.items),
                total: data.pagination.total
            };
        };
        expect(await read('pageSize=1')).toMatchObject({
            total: 3,
            items: [
                {
                    id: manual,
                    method: 'MANUAL',
                    amountMinor: null,
                    createdAt: '2026-05-02T02:59:59.999Z'
                }
            ]
        });
        expect(await read('pageSize=1&page=2')).toMatchObject({
            total: 3,
            items: [{ id: oneTime, addonInstanceId: addon.instanceId }]
        });
        expect(await read('pageSize=1&page=3')).toMatchObject({
            total: 3,
            items: [
                {
                    id: card,
                    creditedAt: edge.toISOString(),
                    state: 'PAID',
                    method: 'CARD',
                    customer: { displayName: marker }
                }
            ]
        });
        // None of these rows belongs to an agreement, so the concept filter leaves nothing.
        expect(await read('concept=AGREEMENT')).toMatchObject({ total: 0, items: [] });
        expect(await read('source=MANUAL&state=MANUAL_AWAITING')).toMatchObject({
            total: 1,
            items: [{ id: manual }]
        });
    });
});
