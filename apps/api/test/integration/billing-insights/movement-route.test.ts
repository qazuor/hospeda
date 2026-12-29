import { integrationEvents, integrationFacts, sql } from '@repo/db';
import { InsightsMovementSchema } from '@repo/schemas';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import {
    createInsightsTestApp,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();

it('passes through a live signup without attaching an amount', async () => {
    await withInsightsRows(async (tx) => {
        const sub = await seedInsightsPrincipal(tx);
        await tx.delete(integrationFacts);
        for (const occurredAt of [
            new Date('2026-10-31T15:00:00Z'),
            new Date('2026-11-03T15:00:00Z')
        ]) {
            await tx.insert(integrationEvents).values({
                seq: sql`(select coalesce(max(seq), 0) + 1 from integration_event)`,
                naturalKey: crypto.randomUUID(),
                type: 'subscription.status_changed',
                occurredAt,
                data: {
                    subscriptionId: sub.id,
                    chainId: sub.id,
                    from: 'PENDING_AUTHORIZATION',
                    to: 'ACTIVE',
                    cancellationReason: null,
                    serviceEndsAt: null
                }
            });
        }
        const response = await createInsightsTestApp().request(
            '/api/v1/admin/billing-insights/movement?month=2026-11'
        );
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(InsightsMovementSchema.parse(data)).toEqual(data);
        expect(data).toMatchObject({ complete: true, counts: { principals: { signups: 1 } } });
    });
});

it('returns null counts for an incomplete month and rejects a future month', async () => {
    const app = createInsightsTestApp();
    const path = '/api/v1/admin/billing-insights/movement';
    const missing = await app.request(`${path}?month=2024-01`);
    expect(missing.status).toBe(200);
    expect(InsightsMovementSchema.parse((await missing.json()).data)).toEqual({
        month: '2024-01',
        partial: false,
        complete: false,
        reason: 'BEYOND_RETENTION',
        counts: null
    });
    const future = await app.request(`${path}?month=2027-01`);
    expect(future.status).toBe(400);
    expect(await future.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
});
