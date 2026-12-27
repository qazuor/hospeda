import type { Destination } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchApi } from '@/lib/api/client';

/**
 * Query keys for destination queries
 */
export const destinationQueryKeys = {
    all: ['destinations'] as const,
    lists: () => [...destinationQueryKeys.all, 'list'] as const,
    list: (filters: Record<string, unknown>) => [...destinationQueryKeys.lists(), filters] as const,
    details: () => [...destinationQueryKeys.all, 'detail'] as const,
    detail: (id: string) => [...destinationQueryKeys.details(), id] as const
};

/**
 * Fetch a single destination by ID
 */
async function fetchDestination(id: string) {
    const result = await fetchApi<{ success: boolean; data: Destination }>({
        path: `/api/v1/admin/destinations/${id}`
    });
    return result.data.data;
}

/**
 * Update a destination
 */
async function updateDestination(id: string, data: Partial<Destination>) {
    const result = await fetchApi<{ success: boolean; data: Destination }>({
        path: `/api/v1/admin/destinations/${id}`,
        method: 'PATCH',
        body: data
    });
    return result.data.data;
}

/**
 * Create a new destination
 */
async function createDestination(data: Partial<Destination>) {
    const result = await fetchApi<{ success: boolean; data: Destination }>({
        path: '/api/v1/admin/destinations',
        method: 'POST',
        body: data
    });
    return result.data.data;
}

/**
 * Delete a destination (soft delete)
 */
async function deleteDestination(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/destinations/${id}`,
        method: 'DELETE'
    });
    return true;
}

/**
 * Restore a deleted destination. The API answers 200 too when somebody else had already
 * restored it, and answers SuccessSchema rather than the entity (HOS-3811).
 */
async function restoreDestination(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/destinations/${id}/restore`,
        method: 'POST'
    });
    return true;
}

/**
 * Hook to fetch a single destination
 */
export const useDestinationQuery = (id: string, options?: { enabled?: boolean }) => {
    return useQuery({
        queryKey: destinationQueryKeys.detail(id),
        queryFn: () => fetchDestination(id),
        enabled: options?.enabled !== false && !!id,
        staleTime: 30_000
    });
};

/**
 * Hook to update a destination
 */
export const useUpdateDestinationMutation = (id: string) => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<Destination>) => updateDestination(id, data),
        onSuccess: (updatedData) => {
            // Update the cache with new data
            queryClient.setQueryData(destinationQueryKeys.detail(id), updatedData);
            // Invalidate the whole entity tree so the list query (keyed by
            // filters, not the `lists()` literal) refetches after an inline edit.
            queryClient.invalidateQueries({ queryKey: destinationQueryKeys.all });
        }
    });
};

/**
 * Hook to create a destination
 */
export const useCreateDestinationMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<Destination>) => createDestination(data),
        onSuccess: () => {
            // Invalidate list queries to refetch
            queryClient.invalidateQueries({ queryKey: destinationQueryKeys.lists() });
        }
    });
};

/**
 * Hook to delete a destination
 */
export const useDeleteDestinationMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => deleteDestination(id),
        onSuccess: (_data, id) => {
            // Remove from cache
            queryClient.removeQueries({ queryKey: destinationQueryKeys.detail(id) });
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: destinationQueryKeys.lists() });
        }
    });
};

/**
 * Hook to restore a deleted destination
 */
export const useRestoreDestinationMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => restoreDestination(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            queryClient.invalidateQueries({ queryKey: destinationQueryKeys.detail(id) });
            queryClient.invalidateQueries({ queryKey: destinationQueryKeys.lists() });
        }
    });
};
