import {
    createPaginatedResponseSchema,
    InsightsTrialConversionSchema,
    InsightsTrialSchema,
    InsightsTrialsQuerySchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** The address selects a view; the endpoint accepts only one trial state at a time. */
export const trialSearchSchema = InsightsTrialsQuerySchema.omit({
    state: true,
    window: true
}).extend({
    view: z.enum(['soon', 'active', 'expired', 'converted']).default('soon')
});
/** Validated list address. */
export type TrialSearch = z.output<typeof trialSearchSchema>;
/** A trial from the validated HTTP response. */
export type TrialRow = z.output<typeof InsightsTrialSchema>;
/** The initial view includes only trials ending within the next seven days. */
export const trialSearchDefaults = trialSearchSchema.parse({});

const pageSchema = createPaginatedResponseSchema(InsightsTrialSchema).shape.data;
const states = {
    soon: 'ACTIVE',
    active: 'ACTIVE',
    expired: 'EXPIRED',
    converted: 'CONVERTED'
} as const;

/** Reads the server-ordered trial page, retaining the previous rows during navigation. */
export function useTrials({ search }: { readonly search: TrialSearch }) {
    return useQuery({
        queryKey: ['billing-insights', 'trials', search],
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            params.set('state', states[search.view]);
            if (search.view === 'soon') params.set('window', '7d');
            if (search.vertical) params.set('vertical', search.vertical);
            if (search.q) params.set('q', search.q);
            if (search.includeInternal !== undefined)
                params.set('includeInternal', String(search.includeInternal));
            params.set('page', String(search.page));
            params.set('pageSize', String(search.pageSize));
            return (
                await fetchApi({
                    path: `/api/v1/admin/billing-insights/trials?${params}`,
                    signal,
                    schema: pageSchema
                })
            ).data;
        }
    });
}

/** Conversion is independent of the current list, filters, and paging. */
export function useTrialConversion() {
    return useQuery({
        queryKey: ['billing-insights', 'trial-conversion'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing-insights/trials/conversion',
                    signal,
                    schema: InsightsTrialConversionSchema
                })
            ).data
    });
}
