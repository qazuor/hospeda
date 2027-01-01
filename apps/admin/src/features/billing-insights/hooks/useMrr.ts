import { InsightsMrrSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** Current revenue summary as returned by the HTTP endpoint. */
export type MrrSummary = z.output<typeof InsightsMrrSchema>;

/** Reads validated recurring revenue independently of any other summary section. */
export function useMrr() {
    return useQuery({
        queryKey: ['billing-insights', 'mrr'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing-insights/mrr',
                    signal,
                    schema: InsightsMrrSchema
                })
            ).data
    });
}
