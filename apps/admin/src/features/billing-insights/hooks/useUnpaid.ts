import {
    createPaginatedResponseSchema,
    InsightsUnpaidQuerySchema,
    InsightsUnpaidSchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** URL filters for the unpaid tab. The tab itself is not sent to the API. */
export const unpaidSearchSchema = InsightsUnpaidQuerySchema.extend({
    tab: z.literal('unpaid').default('unpaid')
});
/** The default unpaid list address. */
export const unpaidSearchDefaults = unpaidSearchSchema.parse({});
/** Parsed address for the unpaid list. */
export type UnpaidSearch = z.output<typeof unpaidSearchSchema>;
/** One unpaid subscription as returned over HTTP. */
export type UnpaidRow = z.output<typeof InsightsUnpaidSchema>;

const pageSchema = createPaginatedResponseSchema(InsightsUnpaidSchema).shape.data;

/** Reads a validated page of unpaid subscriptions, keeping previous rows during pagination. */
export function useUnpaid({ search }: { readonly search: UnpaidSearch }) {
    return useQuery({
        queryKey: ['billing-insights', 'unpaid', search],
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (search.state) params.set('state', search.state);
            if (search.q) params.set('q', search.q);
            if (search.includeInternal !== undefined)
                params.set('includeInternal', String(search.includeInternal));
            params.set('page', String(search.page));
            params.set('pageSize', String(search.pageSize));
            return (
                await fetchApi({
                    path: `/api/v1/admin/billing-insights/unpaid?${params}`,
                    signal,
                    schema: pageSchema
                })
            ).data;
        }
    });
}
