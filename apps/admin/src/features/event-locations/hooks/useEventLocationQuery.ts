import type { EventLocation } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchApi } from '@/lib/api/client';
import { createEntityQueryKeys } from '@/lib/query-keys/factory';

/**
 * Query keys for event location queries. The name is the one of `eventLocationsConfig`: with any
 * other, invalidating the lists here would not reach the list on screen (HOS-3818).
 */
export const eventLocationQueryKeys = createEntityQueryKeys('event-locations');

/**
 * Fetch a single event location by ID
 */
async function fetchEventLocation(id: string) {
    const result = await fetchApi<{ success: boolean; data: EventLocation }>({
        path: `/api/v1/admin/event-locations/${id}`
    });
    return result.data.data;
}

/**
 * Update an event location
 */
async function updateEventLocation(id: string, data: Partial<EventLocation>) {
    const result = await fetchApi<{ success: boolean; data: EventLocation }>({
        path: `/api/v1/admin/event-locations/${id}`,
        method: 'PATCH',
        body: data
    });
    return result.data.data;
}

/**
 * Create a new event location
 */
async function createEventLocation(data: Partial<EventLocation>) {
    const result = await fetchApi<{ success: boolean; data: EventLocation }>({
        path: '/api/v1/admin/event-locations',
        method: 'POST',
        body: data
    });
    return result.data.data;
}

/**
 * Delete an event location (soft delete)
 */
async function deleteEventLocation(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/event-locations/${id}`,
        method: 'DELETE'
    });
    return true;
}

/**
 * Restore a deleted event location. The API answers 200 too when somebody else had already
 * restored it.
 */
async function restoreEventLocation(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/event-locations/${id}/restore`,
        method: 'POST'
    });
    return true;
}

/**
 * Hook to fetch a single event location
 */
export const useEventLocationQuery = (id: string, options?: { enabled?: boolean }) => {
    return useQuery({
        queryKey: eventLocationQueryKeys.detail(id),
        queryFn: () => fetchEventLocation(id),
        enabled: options?.enabled !== false && !!id,
        staleTime: 30_000
    });
};

/**
 * Hook to update an event location
 */
export const useUpdateEventLocationMutation = (id: string) => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<EventLocation>) => updateEventLocation(id, data),
        meta: { errorNotice: 'silent' },
        onSuccess: (updatedData) => {
            // Update the cache with new data
            queryClient.setQueryData(eventLocationQueryKeys.detail(id), updatedData);
            // The PATCH answer has no `cityDestination`, which the detail page shows
            queryClient.invalidateQueries({ queryKey: eventLocationQueryKeys.detail(id) });
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: eventLocationQueryKeys.lists() });
        }
    });
};

/**
 * Hook to create an event location
 */
export const useCreateEventLocationMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<EventLocation>) => createEventLocation(data),
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            // Invalidate list queries to refetch
            queryClient.invalidateQueries({ queryKey: eventLocationQueryKeys.lists() });
        }
    });
};

/**
 * Hook to delete an event location
 */
export const useDeleteEventLocationMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => deleteEventLocation(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            // Remove from cache
            queryClient.removeQueries({ queryKey: eventLocationQueryKeys.detail(id) });
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: eventLocationQueryKeys.lists() });
        }
    });
};

/**
 * Hook to restore a deleted event location
 */
export const useRestoreEventLocationMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => restoreEventLocation(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            queryClient.invalidateQueries({ queryKey: eventLocationQueryKeys.detail(id) });
            queryClient.invalidateQueries({ queryKey: eventLocationQueryKeys.lists() });
        }
    });
};
