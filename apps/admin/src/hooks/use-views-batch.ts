/**
 * Shared hook for fetching batch view stats from the admin views endpoint.
 *
 * Calls GET /api/v1/admin/views/batch with the supplied entity IDs and type,
 * returning a Map<entityId, total> for quick O(1) per-cell lookups. The batch
 * result is stable in the React Query cache for 5 minutes (staleTime).
 *
 * The hook is a no-op (returns an empty Map, isLoading=false) when:
 * - `entityIds` is empty, OR
 * - `enabled` is false (used by callers to gate on ANALYTICS_VIEW permission).
 *
 * @module use-views-batch
 */

import type { TrackableEntityType } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { fetchApi } from '@/lib/api/client';
import { createIdBatcher } from '@/lib/api/id-batcher';

/**
 * Entity type values accepted by the admin batch endpoint: every trackable
 * type from `@repo/schemas` (HOS-1188; it used to be a hand-written trio).
 */
export type ViewsBatchEntityType = `${TrackableEntityType}`;

/** Raw item shape returned by the batch endpoint. */
interface ViewsBatchItem {
    readonly entityId: string;
    readonly unique: number;
    readonly total: number;
}

/** API envelope returned by GET /admin/views/batch. */
interface ViewsBatchResponse {
    readonly success: boolean;
    readonly data: readonly ViewsBatchItem[];
}

/** Input parameters for {@link useViewsBatch}. RO-RO pattern. */
export interface UseViewsBatchParams {
    /** Entity type to query — used as `entityType` query param. */
    readonly entityType: ViewsBatchEntityType;
    /**
     * Array of entity UUIDs whose view counts are requested.
     * When empty, the hook is disabled and returns an empty Map immediately.
     * Maximum 100 entries (enforced by the batch endpoint).
     */
    readonly entityIds: readonly string[];
    /**
     * Master enable flag.
     * Set to `false` to fully suppress the API call (e.g. when the user
     * lacks ANALYTICS_VIEW permission). Defaults to `true`.
     */
    readonly enabled?: boolean;
}

/** Return value of {@link useViewsBatch}. */
export interface UseViewsBatchResult {
    /** Maps each entityId to its total 30-day view count. Zero-filled by the API. */
    readonly viewsMap: ReadonlyMap<string, number>;
    /** True while the batch request is in-flight. */
    readonly isLoading: boolean;
    /** True when the batch request has failed. */
    readonly isError: boolean;
}

/** Stable empty map returned when the hook is disabled. */
const EMPTY_MAP: ReadonlyMap<string, number> = new Map();

async function loadViews({
    entityType,
    ids
}: {
    readonly entityType: ViewsBatchEntityType;
    readonly ids: readonly string[];
}) {
    const response = await fetchApi<ViewsBatchResponse>({
        path: `/api/v1/admin/views/batch?entityType=${entityType}&entityIds=${ids.join(',')}&window=30d`
    });
    return new Map((response.data?.data ?? []).map(({ entityId, total }) => [entityId, total]));
}

const batchers = new Map<ViewsBatchEntityType, ReturnType<typeof createIdBatcher<number>>>();

function requestView({ entityType, id }: { entityType: ViewsBatchEntityType; id: string }) {
    let batcher = batchers.get(entityType);
    if (!batcher) {
        batcher = createIdBatcher({
            maxBatch: 100,
            load: ({ ids }) => loadViews({ entityType, ids })
        });
        batchers.set(entityType, batcher);
    }
    return batcher.request({ id });
}

/**
 * Fetches 30-day total view counts for a page of entities via a single
 * admin batch call.
 *
 * All cells on the same list page that share the same `entityType` and
 * `entityIds` will resolve from the same React Query cache entry, ensuring
 * a single network request per page render.
 *
 * @param params - {@link UseViewsBatchParams}
 * @returns {@link UseViewsBatchResult}
 *
 * @example
 * ```tsx
 * const { viewsMap, isLoading, isError } = useViewsBatch({
 *   entityType: 'ACCOMMODATION',
 *   entityIds: rows.map((r) => r.id),
 *   enabled: hasAnalyticsView,
 * });
 * const total = viewsMap.get(entityId) ?? 0;
 * ```
 */
export function useViewsBatch({
    entityType,
    entityIds,
    enabled = true
}: UseViewsBatchParams): UseViewsBatchResult {
    // Stable sorted key so that different orderings of the same IDs hit the
    // same cache entry. Sort is O(n log n) on 20 items — negligible.
    const sortedIds = useMemo(() => [...entityIds].sort(), [entityIds]);

    const isQueryEnabled = enabled && sortedIds.length > 0;

    const { data, isLoading, isError } = useQuery({
        // INVARIANT: this hook is fixed to window=30d; key includes it defensively
        // so that any future window-parameterised sibling cannot collide with this entry.
        queryKey: ['views-batch', entityType, '30d', sortedIds] as const,
        queryFn: async (): Promise<ReadonlyMap<string, number>> => {
            const [id] = sortedIds;
            // Server requests must not share an accumulator across sessions.
            if (id !== undefined && sortedIds.length === 1 && typeof window !== 'undefined') {
                const total = await requestView({ entityType, id });
                return total === undefined ? EMPTY_MAP : new Map([[id, total]]);
            }
            return loadViews({ entityType, ids: sortedIds });
        },
        enabled: isQueryEnabled,
        staleTime: 5 * 60 * 1000,
        gcTime: 10 * 60 * 1000,
        retry: false
    });

    return {
        viewsMap: data ?? EMPTY_MAP,
        isLoading: isQueryEnabled ? isLoading : false,
        isError: isQueryEnabled ? isError : false
    };
}
