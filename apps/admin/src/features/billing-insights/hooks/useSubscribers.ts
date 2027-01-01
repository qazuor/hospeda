import {
    createPaginatedResponseSchema,
    InsightsSubscriberSchema,
    InsightsSubscribersQuerySchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

const listSchema = createPaginatedResponseSchema(InsightsSubscriberSchema).shape.data;
type SubscriberPage = z.output<typeof listSchema>;

/** URL fields come from the actual list request contract. */
export type SubscriberSearch = z.output<typeof InsightsSubscribersQuerySchema>;
/** One subscriber returned by the API. */
export type SubscriberRow = z.output<typeof InsightsSubscriberSchema>;

/** Parses untrusted URL fields independently, so one invalid field does not erase the rest. */
export function parseSubscriberSearch(search: Record<string, unknown>): SubscriberSearch {
    const sanitized = Object.fromEntries(
        Object.entries(InsightsSubscribersQuerySchema.shape).flatMap(([key, schema]) => {
            const value = search[key];
            const result = schema.safeParse(
                key === 'q' && typeof value === 'number' ? String(value) : value
            );
            return result.success ? [[key, result.data]] : [];
        })
    );
    return InsightsSubscribersQuerySchema.parse(sanitized);
}

/** Fetches one validated page and preserves rows while paging within the same result set. */
export function useSubscribers(search: SubscriberSearch) {
    const { page, ...filters } = search;
    const filterKey = JSON.stringify(filters);
    return useQuery<SubscriberPage>({
        queryKey: ['billing-insights', 'subscribers', filterKey, page],
        placeholderData: (previous, previousQuery) =>
            previousQuery?.queryKey[2] === filterKey ? keepPreviousData(previous) : undefined,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (search.q) params.set('q', search.q);
            if (search.vertical) params.set('vertical', search.vertical);
            if (search.situation) params.set('situation', search.situation);
            if (search.planId) params.set('planId', search.planId);
            if (search.cycle) params.set('cycle', search.cycle);
            if (search.paymentMethod) params.set('paymentMethod', search.paymentMethod);
            if (search.nextChargeFrom) params.set('nextChargeFrom', search.nextChargeFrom);
            if (search.nextChargeTo) params.set('nextChargeTo', search.nextChargeTo);
            if (search.includeInternal) params.set('includeInternal', 'true');
            params.set('sort', search.sort);
            params.set('order', search.order);
            params.set('page', String(search.page));
            params.set('pageSize', String(search.pageSize));
            return (
                await fetchApi({
                    path: `/api/v1/admin/billing-insights/subscribers?${params}`,
                    signal,
                    schema: listSchema
                })
            ).data;
        }
    });
}
