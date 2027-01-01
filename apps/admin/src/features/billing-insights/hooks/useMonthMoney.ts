import {
    InsightsCollectedMonthSchema,
    InsightsExpectedMonthSchema,
    InsightsMonthSchema
} from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

const monthFormat = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    timeZone: MARKET_TIMEZONE
});

/** Resolves the month search against the Argentine billing calendar. */
export function resolveMonthMoneySearch({
    month,
    now = new Date()
}: {
    readonly month: unknown;
    readonly now?: Date;
}) {
    const current = monthFormat.format(now);
    const parsed = InsightsMonthSchema.safeParse(month);
    return { month: parsed.success && parsed.data <= current ? parsed.data : current, current };
}

/** Fetches independent actual and current-month expectation snapshots. */
export function useMonthMoney({
    month,
    current
}: {
    readonly month: string;
    readonly current: string;
}) {
    const collected = useQuery({
        queryKey: ['billing-insights', 'collected', month],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing-insights/collected?month=${encodeURIComponent(month)}`,
                    schema: InsightsCollectedMonthSchema,
                    signal
                })
            ).data
    });
    const expected = useQuery({
        queryKey: ['billing-insights', 'expected', current],
        enabled: month === current,
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing-insights/expected',
                    schema: InsightsExpectedMonthSchema,
                    signal
                })
            ).data
    });
    return { collected, expected };
}
