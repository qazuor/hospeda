/**
 * Query hooks of the personal access links screen (HOS-3217 F2): list, create and
 * revoke. The raw token only ever lives in the create mutation's result.
 */

import type {
    PublicStatsAccessLink,
    PublicStatsAccessLinkCreate,
    PublicStatsAccessLinkCreated
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

const LINKS_PATH = '/api/v1/admin/public-stats/links';

/** Query-key factory. */
export const accessLinksQueryKeys = {
    list: ['public-stats', 'links'] as const
} as const;

/** The links, newest first. */
export function useAccessLinks() {
    return useQuery({
        queryKey: accessLinksQueryKeys.list,
        queryFn: async (): Promise<readonly PublicStatsAccessLink[]> => {
            const response = await fetchApi<{ data: { items: PublicStatsAccessLink[] } }>({
                path: LINKS_PATH
            });
            return response.data.data.items;
        }
    });
}

/** Creates a link; the result carries the one-time raw token. */
export function useCreateAccessLink() {
    const queryClient = useQueryClient();
    return useMutation({
        // The result holds the raw token. `reset()` detaches the observer and `gcTime: 0`
        // then evicts the mutation from the MutationCache at once, instead of after 5 minutes.
        gcTime: 0,
        mutationFn: async (input: PublicStatsAccessLinkCreate) => {
            const response = await fetchApi<{ data: PublicStatsAccessLinkCreated }>({
                path: LINKS_PATH,
                method: 'POST',
                body: input
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: accessLinksQueryKeys.list })
    });
}

/** Revokes a link by id. */
export function useRevokeAccessLink() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ id }: { readonly id: string }) => {
            const response = await fetchApi<{ data: PublicStatsAccessLink }>({
                path: `${LINKS_PATH}/${encodeURIComponent(id)}/revoke`,
                method: 'POST'
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: accessLinksQueryKeys.list })
    });
}
