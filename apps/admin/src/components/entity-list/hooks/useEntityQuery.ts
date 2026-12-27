import { hashKey, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { createEntityQueryKeys } from '@/lib/query-keys/factory';
import type { EntityQueryParams, EntityQueryResponse } from '../types';

/**
 * Generic hook for entity queries with improved query key management
 * Uses hierarchical query keys for better cache invalidation
 */
export const useEntityQuery = <TData>(
    entityName: string,
    queryFn: (params: EntityQueryParams) => Promise<EntityQueryResponse<TData>>,
    params: EntityQueryParams
) => {
    const queryKeys = useMemo(() => createEntityQueryKeys(entityName), [entityName]);

    return useQuery<EntityQueryResponse<TData>, Error>({
        queryKey: queryKeys.list(params),
        queryFn: () => queryFn(params),
        // Keep the previous page's rows on screen while the next page loads, so
        // the table does not flash empty between pages (HOS-3934). When the
        // entity itself changes (another `name`), the previous data belongs to
        // another table: drop it instead of keeping it. An answer without rows is
        // dropped too: there is nothing to keep, and it would read as "no
        // results" for a load that has not finished.
        placeholderData: (previousData, previousQuery) => {
            if (!previousData?.data.length || previousQuery?.queryKey[0] !== entityName) {
                return undefined;
            }
            // The last element of a list key is its params.
            const previous = previousQuery.queryKey.at(-1) as EntityQueryParams;
            const sameRows =
                hashKey([previous.q, previous.filters]) === hashKey([params.q, params.filters]);
            // The total of other filters would let the operator page past the end
            // of the new ones: it is unknown until they load.
            return sameRows ? previousData : { ...previousData, total: 0 };
        },
        staleTime: 30_000, // 30 seconds
        gcTime: 5 * 60 * 1000, // 5 minutes
        retry: (failureCount, error) => {
            // Don't retry on client errors (4xx)
            if (error && typeof error === 'object' && 'status' in error) {
                const status = error.status as number;
                if (status >= 400 && status < 500) {
                    return false;
                }
            }
            return failureCount < 2;
        },
        retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
        refetchOnWindowFocus: false, // Lists don't need to refetch on focus
        refetchOnReconnect: true
    });
};
