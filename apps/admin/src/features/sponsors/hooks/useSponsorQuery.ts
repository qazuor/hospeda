import type { PostSponsor } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchApi } from '@/lib/api/client';

/**
 * Query keys for sponsor queries
 */
export const sponsorQueryKeys = {
    all: ['sponsors'] as const,
    lists: () => [...sponsorQueryKeys.all, 'list'] as const,
    list: (filters: Record<string, unknown>) => [...sponsorQueryKeys.lists(), filters] as const,
    details: () => [...sponsorQueryKeys.all, 'detail'] as const,
    detail: (id: string) => [...sponsorQueryKeys.details(), id] as const
};

/**
 * Fetch a single sponsor by ID
 */
async function fetchSponsor(id: string) {
    const result = await fetchApi<{ success: boolean; data: PostSponsor }>({
        path: `/api/v1/admin/post-sponsors/${id}`
    });
    return result.data.data;
}

/**
 * Update a sponsor
 */
async function updateSponsor(id: string, data: Partial<PostSponsor>) {
    const result = await fetchApi<{ success: boolean; data: PostSponsor }>({
        path: `/api/v1/admin/post-sponsors/${id}`,
        method: 'PATCH',
        body: data
    });
    return result.data.data;
}

/**
 * Create a new sponsor
 */
async function createSponsor(data: Partial<PostSponsor>) {
    const result = await fetchApi<{ success: boolean; data: PostSponsor }>({
        path: '/api/v1/admin/post-sponsors',
        method: 'POST',
        body: data
    });
    return result.data.data;
}

/**
 * Delete a sponsor (soft delete)
 */
async function deleteSponsor(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/post-sponsors/${id}`,
        method: 'DELETE'
    });
    return true;
}

/**
 * Restore a deleted sponsor. The API answers 200 too when somebody else had already
 * restored it (HOS-3810).
 */
async function restoreSponsor(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/post-sponsors/${id}/restore`,
        method: 'POST'
    });
    return true;
}

/**
 * Hook to fetch a single sponsor
 */
export const useSponsorQuery = (id: string, options?: { enabled?: boolean }) => {
    return useQuery({
        queryKey: sponsorQueryKeys.detail(id),
        queryFn: () => fetchSponsor(id),
        enabled: options?.enabled !== false && !!id,
        staleTime: 30_000
    });
};

/**
 * Hook to update a sponsor
 */
export const useUpdateSponsorMutation = (id: string) => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<PostSponsor>) => updateSponsor(id, data),
        meta: { errorNotice: 'silent' },
        onSuccess: (updatedData) => {
            // Update the cache with new data
            queryClient.setQueryData(sponsorQueryKeys.detail(id), updatedData);
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: sponsorQueryKeys.lists() });
        }
    });
};

/**
 * Hook to create a sponsor
 */
export const useCreateSponsorMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<PostSponsor>) => createSponsor(data),
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            // Invalidate list queries to refetch
            queryClient.invalidateQueries({ queryKey: sponsorQueryKeys.lists() });
        }
    });
};

/**
 * Hook to delete a sponsor
 */
export const useDeleteSponsorMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => deleteSponsor(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            // Remove from cache
            queryClient.removeQueries({ queryKey: sponsorQueryKeys.detail(id) });
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: sponsorQueryKeys.lists() });
        }
    });
};

/**
 * Hook to restore a deleted sponsor
 */
export const useRestoreSponsorMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => restoreSponsor(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            queryClient.invalidateQueries({ queryKey: sponsorQueryKeys.detail(id) });
            queryClient.invalidateQueries({ queryKey: sponsorQueryKeys.lists() });
        }
    });
};
