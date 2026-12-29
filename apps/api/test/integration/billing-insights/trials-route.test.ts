import { coveredPeriods, eq, users } from '@repo/db';
import { InsightsTrialConversionSchema, InsightsTrialSchema, TrialStatusEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import { seedMoneyPayment } from '../../../../../packages/service-core/test/integration/services/support/insights-money-fixtures';
import { seedInsightsTrial } from '../../../../../packages/service-core/test/integration/services/support/insights-trial-fixtures';
import {
    createInsightsTestApp,
    setupInsightsRouteDb,
    withInsightsRows
} from './insights-route-fixture';

setupInsightsRouteDb();
const path = '/api/v1/admin/billing-insights/trials';

it('returns only the active trials ending by the seventh local day, soonest first', async () => {
    await withInsightsRows(async (tx) => {
        const marker = `insights-${crypto.randomUUID()}`;
        const ids: string[] = [];
        for (const ends of [
            '2026-12-23T02:59:59Z',
            '2026-12-16T02:59:59Z',
            '2026-12-23T03:00:00Z',
            '2026-12-15T14:59:59Z'
        ]) {
            const [user] = await tx
                .insert(users)
                .values({ email: `${marker}-${ids.length}@example.test` })
                .returning({ id: users.id });
            if (!user) throw new Error('Missing owner');
            ids.push(
                await seedInsightsTrial(tx, {
                    userId: user.id,
                    clock: { startedAt: new Date('2026-12-01T03:00:00Z'), endsAt: new Date(ends) }
                })
            );
        }
        const response = await createInsightsTestApp().request(`${path}?window=7d&q=${marker}`);
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(
            InsightsTrialSchema.array()
                .parse(body.data.items)
                .map(({ id }) => id)
        ).toEqual([ids[1], ids[0]]);
        expect(body.data.pagination.total).toBe(2);
    });
});

it('forwards state, vertical and includeInternal and returns the credited paidAt', async () => {
    await withInsightsRows(async (tx) => {
        const marker = `insights-${crypto.randomUUID()}`;
        const sub = await seedInsightsPrincipal(tx);
        await tx
            .update(users)
            .set({ email: `${marker}-paid@example.test`, isInternalAccount: true })
            .where(eq(users.id, sub.userId));
        const startedAt = new Date('2026-11-01T03:00:00Z');
        const endsAt = new Date('2026-11-15T03:00:00Z');
        const paidAt = new Date('2026-11-12T15:24:30Z');
        const clock = { startedAt, endsAt };
        const status = TrialStatusEnum.TRIAL_CONVERTED;
        const id = await seedInsightsTrial(tx, { userId: sub.userId, clock, status });
        await seedInsightsTrial(tx, { userId: sub.userId, clock, status, vertical: 'venue' });
        const [expired] = await tx
            .insert(users)
            .values({ email: `${marker}-expired@example.test` })
            .returning({ id: users.id });
        if (!expired) throw new Error('Missing owner');
        await seedInsightsTrial(tx, { userId: expired.id, clock });
        const paymentId = await seedMoneyPayment(tx, { subscriptionId: sub.id, receiptAt: paidAt });
        await tx.insert(coveredPeriods).values({
            paymentId,
            subscriptionId: sub.id,
            periodStart: startedAt,
            creditedAt: paidAt
        });

        const app = createInsightsTestApp();
        const filters = `state=CONVERTED&vertical=accommodation&q=${marker}`;
        const excluded = await app.request(`${path}?${filters}`);
        expect(excluded.status).toBe(200);
        expect((await excluded.json()).data.pagination.total).toBe(0);

        const response = await app.request(`${path}?${filters}&includeInternal=true`);
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.data.pagination.total).toBe(1);
        expect(InsightsTrialSchema.array().parse(body.data.items)).toMatchObject([
            {
                id,
                state: 'CONVERTED',
                vertical: 'accommodation',
                customer: { internal: true },
                paidAt: paidAt.toISOString()
            }
        ]);
    });
});

it('shows paid conversion in its cohort and null for an empty cohort', async () => {
    await withInsightsRows(async (tx) => {
        await tx.update(users).set({ isInternalAccount: true });
        const sub = await seedInsightsPrincipal(tx);
        const startedAt = new Date('2026-11-01T03:00:00Z');
        const endsAt = new Date('2026-11-15T03:00:00Z');
        await seedInsightsTrial(tx, { userId: sub.userId, clock: { startedAt, endsAt } });
        const paymentId = await seedMoneyPayment(tx, { subscriptionId: sub.id, receiptAt: endsAt });
        await tx.insert(coveredPeriods).values({
            paymentId,
            subscriptionId: sub.id,
            periodStart: startedAt,
            creditedAt: endsAt
        });
        const response = await createInsightsTestApp().request(`${path}/conversion`);
        expect(response.status).toBe(200);
        const months = InsightsTrialConversionSchema.parse((await response.json()).data);
        expect(months.find(({ month }) => month === '2026-11')).toMatchObject({
            ended: 1,
            converted: 1,
            rate: 1
        });
        expect(months.find(({ month }) => month === '2026-12')?.rate).toBeNull();
    });
});
