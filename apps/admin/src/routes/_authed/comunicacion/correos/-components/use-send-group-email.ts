/**
 * @file use-send-group-email.ts
 * @description TanStack Query hook that confirms a direct email to a group (HOS-3832).
 */

import {
    type SendDirectEmailGroupRequest,
    SendDirectEmailGroupResponseSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { directEmailQueryKeys } from '@/hooks/direct-email';
import { fetchApi } from '@/lib/api/client';

const GROUP_PATH = '/api/v1/admin/direct-emails/group';

/**
 * Leaves a group email in the queue. Repeating the same key answers with the send it created.
 * The history is refreshed whatever the answer: a lost one may have created the send. The screen
 * shows the error.
 */
export function useSendGroupEmail() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (request: SendDirectEmailGroupRequest) => {
            const { data } = await fetchApi({
                path: GROUP_PATH,
                route: GROUP_PATH,
                method: 'POST',
                body: request,
                schema: SendDirectEmailGroupResponseSchema
            });
            return data;
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: directEmailQueryKeys.lists() })
    });
}
