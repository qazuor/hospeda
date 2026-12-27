import type { Post } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { createContentStateMutationHooks } from '@/features/content/hooks/useContentStateMutations';
import { fetchApi } from '@/lib/api/client';
import { adminLogger } from '@/utils/logger';

/**
 * Query keys for post operations
 */
export const postQueryKeys = {
    all: ['posts'] as const,
    lists: () => [...postQueryKeys.all, 'list'] as const,
    list: (filters: Record<string, unknown>) => [...postQueryKeys.lists(), filters] as const,
    details: () => [...postQueryKeys.all, 'detail'] as const,
    detail: (id: string) => [...postQueryKeys.details(), id] as const
};

/**
 * The three dedicated state-transition mutations for posts (HOS-374 §7.6.4).
 *
 * Built once at module scope: `InlineStateSelectCell` invokes the hook factory
 * on every render, so it must be a stable reference. These replace the generic
 * update mutation for `moderationState` / `visibility` / `lifecycleState`, which
 * the update payload no longer accepts.
 */
export const POST_STATE_MUTATIONS = createContentStateMutationHooks({
    entity: 'posts',
    queryKeys: postQueryKeys
});

/**
 * Fetch a single post by ID
 */
async function fetchPost(id: string) {
    const result = await fetchApi<{ success: boolean; data: Post }>({
        path: `/api/v1/admin/posts/${id}`
    });
    return result.data.data;
}

/**
 * Update a post
 */
async function updatePost(id: string, data: Partial<Post>) {
    const result = await fetchApi<{ success: boolean; data: Post }>({
        path: `/api/v1/admin/posts/${id}`,
        method: 'PATCH',
        body: data
    });
    return result.data.data;
}

/**
 * Create a new post
 */
async function createPost(data: Partial<Post>) {
    const result = await fetchApi<{ success: boolean; data: Post }>({
        path: '/api/v1/admin/posts',
        method: 'POST',
        body: data
    });
    return result.data.data;
}

/**
 * Delete a post (soft delete)
 */
async function deletePost(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/posts/${id}`,
        method: 'DELETE'
    });
    return true;
}

/**
 * Restore a deleted post. The API answers 200 too when somebody else had already
 * restored it (HOS-3816).
 */
async function restorePost(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/posts/${id}/restore`,
        method: 'POST'
    });
    return true;
}

/**
 * Hook to fetch a single post by ID
 */
export const usePostQuery = (id: string, options?: { enabled?: boolean }) => {
    return useQuery({
        queryKey: postQueryKeys.detail(id),
        queryFn: () => fetchPost(id),
        enabled: options?.enabled !== false && !!id,
        staleTime: 30_000
    });
};

/**
 * Hook to update a post
 */
export const useUpdatePostMutation = (id: string) => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<Post>) => updatePost(id, data),
        onSuccess: (updatedData) => {
            adminLogger.debug('[PostMutation] Post updated successfully', {
                id,
                data: updatedData
            });

            // Update the cache with new data
            queryClient.setQueryData(postQueryKeys.detail(id), updatedData);
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: postQueryKeys.lists() });
        },
        onError: (error) => {
            adminLogger.error('[PostMutation] Failed to update post', { id, error });
        }
    });
};

/**
 * Hook to create a new post
 */
export const useCreatePostMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<Post>) => createPost(data),
        onSuccess: (data) => {
            adminLogger.debug('[PostMutation] Post created successfully', data);

            // Invalidate list queries to refetch
            queryClient.invalidateQueries({ queryKey: postQueryKeys.lists() });
        },
        onError: (error) => {
            adminLogger.error('[PostMutation] Failed to create post', error);
        }
    });
};

/**
 * Hook to delete a post
 */
export const useDeletePostMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => deletePost(id),
        onSuccess: (_data, id) => {
            adminLogger.debug('[PostMutation] Post deleted successfully', { id });

            // Remove from cache
            queryClient.removeQueries({ queryKey: postQueryKeys.detail(id) });
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: postQueryKeys.lists() });
        },
        onError: (error, id) => {
            adminLogger.error('[PostMutation] Failed to delete post', { id, error });
        }
    });
};

/**
 * Hook to restore a deleted post
 */
export const useRestorePostMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => restorePost(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            adminLogger.debug('[PostMutation] Post restored successfully', { id });

            queryClient.invalidateQueries({ queryKey: postQueryKeys.detail(id) });
            queryClient.invalidateQueries({ queryKey: postQueryKeys.lists() });
        },
        onError: (error, id) => {
            adminLogger.error('[PostMutation] Failed to restore post', { id, error });
        }
    });
};
