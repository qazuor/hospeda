import { InsightsMovementSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Reads movement for the month selected in the business summary. */
export function useMovement({ month }: { readonly month: string }) {
    return useQuery({
        queryKey: ['billing-insights', 'movement', month],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing-insights/movement?month=${encodeURIComponent(month)}`,
                    schema: InsightsMovementSchema,
                    signal
                })
            ).data
    });
}
