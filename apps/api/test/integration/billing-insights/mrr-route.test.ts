import { InsightsMrrSchema } from '@repo/schemas';
import { readBusinessMrr } from '@repo/service-core';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import {
    createInsightsTestApp,
    insightsActor,
    insightsClock,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();

it('returns the service breakdowns and includes an active principal at its recurring price', async () => {
    await withInsightsRows(async (tx) => {
        const before = await readBusinessMrr({ actor: insightsActor }, { clock: insightsClock });
        await seedInsightsPrincipal(tx, { amountMinor: 9100 });
        const expected = await readBusinessMrr({ actor: insightsActor }, { clock: insightsClock });
        const response = await createInsightsTestApp().request(
            '/api/v1/admin/billing-insights/mrr'
        );
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(InsightsMrrSchema.parse(data)).toEqual({
            ...expected,
            generatedAt: insightsClock.now().toISOString()
        });
        expect(data.total.mrrMinor).toBe(before.total.mrrMinor + 9100);
    });
});
