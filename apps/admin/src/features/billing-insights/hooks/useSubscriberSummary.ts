import { InsightsSubscribersSummarySchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Reads global business counts independently of the table and its filters. */
export function useSubscriberSummary() {
    return useQuery({
        queryKey: ['billing-insights', 'subscriber-summary'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing-insights/subscribers/summary',
                    schema: InsightsSubscribersSummarySchema,
                    signal
                })
            ).data
    });
}
