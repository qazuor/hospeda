import type { EventOrganizer } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchApi } from '@/lib/api/client';
import { createEntityQueryKeys } from '@/lib/query-keys/factory';

/**
 * Query keys for event organizer queries. The name is the one of `eventOrganizersConfig`:
 * with any other, invalidating the lists here would not reach the list on screen (HOS-3810).
 */
export const eventOrganizerQueryKeys = createEntityQueryKeys('event-organizers');

/**
 * Fetch a single event organizer by ID
 */
async function fetchEventOrganizer(id: string) {
    const result = await fetchApi<{ success: boolean; data: EventOrganizer }>({
        path: `/api/v1/admin/event-organizers/${id}`
    });
    return result.data.data;
}

/**
 * Update an event organizer
 */
async function updateEventOrganizer(id: string, data: Partial<EventOrganizer>) {
    const result = await fetchApi<{ success: boolean; data: EventOrganizer }>({
        path: `/api/v1/admin/event-organizers/${id}`,
        method: 'PATCH',
        body: data
    });
    return result.data.data;
}

/**
 * Create a new event organizer
 */
async function createEventOrganizer(data: Partial<EventOrganizer>) {
    const result = await fetchApi<{ success: boolean; data: EventOrganizer }>({
        path: '/api/v1/admin/event-organizers',
        method: 'POST',
        body: data
    });
    return result.data.data;
}

/**
 * Delete an event organizer (soft delete)
 */
async function deleteEventOrganizer(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/event-organizers/${id}`,
        method: 'DELETE'
    });
    return true;
}

/**
 * Restore a deleted event organizer. The API answers 200 too when somebody else had already
 * restored it (HOS-3810).
 */
async function restoreEventOrganizer(id: string) {
    await fetchApi<{ success: boolean }>({
        path: `/api/v1/admin/event-organizers/${id}/restore`,
        method: 'POST'
    });
    return true;
}

/**
 * Hook to fetch a single event organizer
 */
export const useEventOrganizerQuery = (id: string, options?: { enabled?: boolean }) => {
    return useQuery({
        queryKey: eventOrganizerQueryKeys.detail(id),
        queryFn: () => fetchEventOrganizer(id),
        enabled: options?.enabled !== false && !!id,
        staleTime: 30_000
    });
};

/**
 * Hook to update an event organizer
 */
export const useUpdateEventOrganizerMutation = (id: string) => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<EventOrganizer>) => updateEventOrganizer(id, data),
        meta: { errorNotice: 'silent' },
        onSuccess: (updatedData) => {
            // Update the cache with new data
            queryClient.setQueryData(eventOrganizerQueryKeys.detail(id), updatedData);
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: eventOrganizerQueryKeys.lists() });
        }
    });
};

/**
 * Hook to create an event organizer
 */
export const useCreateEventOrganizerMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: Partial<EventOrganizer>) => createEventOrganizer(data),
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            // Invalidate list queries to refetch
            queryClient.invalidateQueries({ queryKey: eventOrganizerQueryKeys.lists() });
        }
    });
};

/**
 * Hook to delete an event organizer
 */
export const useDeleteEventOrganizerMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => deleteEventOrganizer(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            // Remove from cache
            queryClient.removeQueries({ queryKey: eventOrganizerQueryKeys.detail(id) });
            // Invalidate list queries
            queryClient.invalidateQueries({ queryKey: eventOrganizerQueryKeys.lists() });
        }
    });
};

/**
 * Hook to restore a deleted event organizer
 */
export const useRestoreEventOrganizerMutation = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => restoreEventOrganizer(id),
        meta: { errorNotice: 'silent' },
        onSuccess: (_data, id) => {
            queryClient.invalidateQueries({ queryKey: eventOrganizerQueryKeys.detail(id) });
            queryClient.invalidateQueries({ queryKey: eventOrganizerQueryKeys.lists() });
        }
    });
};
