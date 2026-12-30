import { eq, subscriptions } from '@repo/db';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import { hideCommittedAccounts } from '../../../../../packages/service-core/test/integration/services/support/insights-money-fixtures';
import {
    createInsightsTestApp,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();
const prefix = '/api/v1/admin/billing-insights';

it('returns period prices and ISO dates and reconciles overdue rows with the summary', async () => {
    await withInsightsRows(async (tx) => {
        await hideCommittedAccounts(tx);
        const grace = await seedInsightsPrincipal(tx, {
            status: 'GRACE_PERIOD',
            amountMinor: 2000
        });
        const suspended = await seedInsightsPrincipal(tx, { status: 'SUSPENDED' });
        const since = new Date('2026-12-12T12:00:00Z');
        const suspendsAt = new Date('2026-12-16T12:00:00Z');
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: since, graceStartedAt: since, graceEndsAt: suspendsAt })
            .where(eq(subscriptions.id, grace.id));
        const [unknown] = await tx
            .insert(subscriptions)
            .values({
                userId: suspended.userId,
                vertical: 'accommodation',
                paymentMethod: 'CARD',
                class: 'COMPLEMENTO',
                status: 'ACTIVE',
                nextChargeAt: since
            })
            .returning({ id: subscriptions.id });
        const app = createInsightsTestApp();
        const response = await app.request(`${prefix}/unpaid?state=overdue`);
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(data.items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    id: grace.id,
                    state: 'grace',
                    customer: expect.objectContaining({ id: grace.userId }),
                    plan: expect.any(String),
                    amountMinor: 2000,
                    since: since.toISOString(),
                    suspendsAt: suspendsAt.toISOString()
                }),
                expect.objectContaining({
                    id: unknown?.id,
                    state: 'overdue',
                    amountMinor: null,
                    suspendsAt: null
                })
            ])
        );
        expect(data.pagination.total).toBe(2);
        const summary = await app.request(`${prefix}/expected`);
        expect(summary.status).toBe(200);
        expect((await summary.json()).data.overdue).toEqual({
            count: 2,
            amountMinor: 2000,
            unpricedCount: 1
        });
        const onlySuspended = await app.request(`${prefix}/unpaid?state=suspended&pageSize=1`);
        expect(onlySuspended.status).toBe(200);
        expect((await onlySuspended.json()).data.items).toEqual([
            expect.objectContaining({ id: suspended.id })
        ]);
        expect((await app.request(`${prefix}/unpaid?state=invalid`)).status).toBe(400);
    });
});
