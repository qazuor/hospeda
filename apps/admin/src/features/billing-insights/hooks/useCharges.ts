import {
    createPaginatedResponseSchema,
    InsightsChargeSchema,
    InsightsChargesQuerySchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

const pageSchema = createPaginatedResponseSchema(InsightsChargeSchema).shape.data;

/** One unified charge as delivered by the HTTP endpoint. */
export type ChargeRow = z.output<typeof InsightsChargeSchema>;
/** List search values accepted by the charges endpoint. */
export type ChargeSearch = z.output<typeof InsightsChargesQuerySchema>;
/** Defaults shared by route validation and filter controls. */
export const chargeSearchDefaults = InsightsChargesQuerySchema.parse({});

/** Address of the manual installment list, independent of the unpaid list. */
export const manualSearchSchema = InsightsChargesQuerySchema.pick({
    page: true,
    pageSize: true
}).extend({
    tab: z.literal('manual').default('manual'),
    state: z.enum(['MANUAL_AWAITING', 'MANUAL_UNPAID', 'PAID', 'review']).default('MANUAL_AWAITING')
});
/** Default address for manual payments. */
export const manualSearchDefaults = manualSearchSchema.parse({});
/** Validated manual tab search. */
export type ManualSearch = z.output<typeof manualSearchSchema>;

/** Reads manual charges in due date order, using the server-side review filter. */
export function useManualCharges({ search }: { readonly search: ManualSearch }) {
    return useCharges({
        search: {
            source: 'MANUAL',
            sort: 'dueAt',
            page: search.page,
            pageSize: search.pageSize,
            state: search.state === 'review' ? undefined : search.state,
            inReview: search.state === 'review'
        }
    });
}

/** Reads one validated page, preserving old rows while the new page or sort loads. */
export function useCharges({ search }: { readonly search: ChargeSearch }) {
    return useQuery({
        queryKey: ['billing-insights', 'charges', search],
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (search.state) params.set('state', search.state);
            if (search.source) params.set('source', search.source);
            if (search.concept) params.set('concept', search.concept);
            if (search.vertical) params.set('vertical', search.vertical);
            if (search.inReview !== undefined) params.set('inReview', String(search.inReview));
            if (search.from) params.set('from', search.from);
            if (search.to) params.set('to', search.to);
            if (search.q) params.set('q', search.q);
            if (search.includeInternal !== undefined)
                params.set('includeInternal', String(search.includeInternal));
            params.set('sort', search.sort);
            params.set('page', String(search.page));
            params.set('pageSize', String(search.pageSize));
            return (
                await fetchApi({
                    path: `/api/v1/admin/billing-insights/charges?${params}`,
                    signal,
                    schema: pageSchema
                })
            ).data;
        }
    });
}
