/**
 * @file use-direct-email-segments.ts
 * @description TanStack Query hooks for the groups a direct email can be sent to (HOS-3830):
 * the fixed list, and who one of them would reach right now.
 */

import {
    DirectEmailAudiencePreviewSchema,
    type DirectEmailSegmentKey,
    DirectEmailSegmentListSchema
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { directEmailQueryKeys } from '@/hooks/direct-email';
import { fetchApi } from '@/lib/api/client';

const SEGMENTS_PATH = '/api/v1/admin/direct-emails/segments';

/** The fixed list of groups, with their name and who is in each one. */
export function useDirectEmailSegments() {
    return useQuery({
        queryKey: directEmailQueryKeys.segments(),
        queryFn: async () => {
            const { data } = await fetchApi({
                path: SEGMENTS_PATH,
                route: SEGMENTS_PATH,
                schema: DirectEmailSegmentListSchema
            });
            return data.segments;
        }
    });
}

/**
 * Who a send to one group would reach right now. The answer has names and addresses of people,
 * so it is dropped as soon as the screen stops showing it.
 */
export function useDirectEmailAudience({ segment }: { readonly segment: DirectEmailSegmentKey }) {
    return useQuery({
        queryKey: directEmailQueryKeys.audience(segment),
        queryFn: async () => {
            const { data } = await fetchApi({
                path: `${SEGMENTS_PATH}/${segment}/audience`,
                route: `${SEGMENTS_PATH}/:key/audience`,
                schema: DirectEmailAudiencePreviewSchema
            });
            return data;
        },
        staleTime: 0,
        gcTime: 0
    });
}
