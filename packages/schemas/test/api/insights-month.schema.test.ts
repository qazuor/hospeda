import { expect, it } from 'vitest';
import {
    InsightsExpectedMonthSchema,
    InsightsProjectionSchema
} from '../../src/api/billing/insights-month.schema.js';

it('requires integer minor units and reports unpriced charges separately', () => {
    const empty = { amountMinor: 0, count: 0, unpricedCount: 0 };
    const data = {
        month: '2026-12',
        collectedSubscriptionsMinor: 250,
        upcoming: empty,
        overdue: { ...empty, count: 1, unpricedCount: 1 },
        expectedMinor: 250,
        withoutDateCount: 0
    };
    expect(InsightsExpectedMonthSchema.parse(data)).toEqual(data);
    expect(InsightsExpectedMonthSchema.safeParse({ ...data, expectedMinor: 250.5 }).success).toBe(
        false
    );
    expect(
        InsightsExpectedMonthSchema.safeParse({ ...data, overdue: { ...empty, unpricedCount: -1 } })
            .success
    ).toBe(false);
});

it('requires six valid months and an independent unscheduled count', () => {
    const months = Array.from({ length: 6 }, (_, index) => ({
        month: `2027-0${index + 1}`,
        amountMinor: 0,
        charges: 0
    }));
    const data = { months, unpricedCount: 0, unscheduledCount: 1 };
    expect(InsightsProjectionSchema.parse(data)).toEqual(data);
    expect(
        InsightsProjectionSchema.safeParse({ ...data, months: months.slice(0, 5) }).success
    ).toBe(false);
    expect(InsightsProjectionSchema.safeParse({ months, unpricedCount: 0 }).success).toBe(false);
});
