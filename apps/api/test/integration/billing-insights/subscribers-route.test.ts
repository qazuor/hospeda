import { eq, planVersions, subscriptions, users } from '@repo/db';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import { hideCommittedAccounts } from '../../../../../packages/service-core/test/integration/services/support/insights-money-fixtures';
import {
    createInsightsTestApp,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();

it('lists one resolved title, forwards combined filters and keeps internal accounts opt-in', async () => {
    await withInsightsRows(async (tx) => {
        await hideCommittedAccounts(tx);
        const active = await seedInsightsPrincipal(tx);
        const internal = await seedInsightsPrincipal(tx);
        await tx
            .update(users)
            .set({ isInternalAccount: true })
            .where(eq(users.id, internal.userId));
        await tx.insert(subscriptions).values({
            userId: active.userId,
            vertical: 'accommodation',
            class: 'PRINCIPAL',
            paymentMethod: 'CARD',
            status: 'CANCELLED',
            planVersionId: active.planVersionId,
            billingOptionId: active.billingOptionId
        });
        const when = new Date('2026-12-21T02:59:59.999Z');
        await tx
            .update(subscriptions)
            .set({ nextChargeAt: when })
            .where(eq(subscriptions.id, active.id));
        const [plan] = await tx
            .select({ id: planVersions.planId })
            .from(planVersions)
            .where(eq(planVersions.id, active.planVersionId));
        const app = createInsightsTestApp();
        const prefix = '/api/v1/admin/billing-insights/subscribers';
        const read = async (suffix: string) => {
            const response = await app.request(`${prefix}${suffix}`);
            expect(response.status).toBe(200);
            return (await response.json()).data;
        };
        for (const suffix of ['', '?includeInternal=false']) {
            const data = await read(suffix);
            expect(data.items).toEqual([
                expect.objectContaining({
                    subscriptionId: active.id,
                    situation: 'PAYING',
                    nextChargeAt: when.toISOString(),
                    since: expect.stringMatching(/Z$/)
                })
            ]);
            expect(data.pagination.total).toBe(1);
        }
        expect((await read(`?includeInternal=true&q=${internal.userId}`)).items).toEqual([
            expect.objectContaining({ subscriptionId: internal.id, internal: true })
        ]);
        expect((await read('/summary')).bySituation.PAYING).toBe(1);
        const filters = `?vertical=accommodation&situation=PAYING&planId=${plan?.id}&cycle=monthly&paymentMethod=CARD&nextChargeFrom=2026-12-20`;
        expect((await read(`${filters}&nextChargeTo=2026-12-20&pageSize=1`)).pagination.total).toBe(
            1
        );
        expect((await read(`${filters}&nextChargeTo=2026-12-19`)).pagination.total).toBe(0);
        expect((await app.request(`${prefix}?includeInternal=yes`)).status).toBe(400);
    });
});
