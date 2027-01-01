import { InsightsProjectionSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Reads the current projection independently of the selected historical month. */
export function useProjection() {
    return useQuery({
        queryKey: ['billing-insights', 'projection'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing-insights/projection',
                    schema: InsightsProjectionSchema,
                    signal
                })
            ).data
    });
}
