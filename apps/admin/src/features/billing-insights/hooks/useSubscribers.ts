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
            for (const [key, value] of Object.entries(search)) {
                if (value !== undefined) params.set(key, String(value));
            }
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
