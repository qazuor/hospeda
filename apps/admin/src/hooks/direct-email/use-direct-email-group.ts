/**
 * @file use-direct-email-group.ts
 * @description TanStack Query hooks to follow and stop a direct email to a group (HOS-3843).
 *
 * The progress is the only clock: while the send runs it is read every few seconds, and each
 * read refreshes the people too, so both always tell the same story. After the first read that
 * says the send is over there is one more, because the email that was on its way when it ended
 * gets its result a moment later.
 */

import {
    type DirectEmailGroupProgress,
    DirectEmailGroupProgressSchema,
    DirectEmailGroupRecipientSchema,
    type DirectEmailGroupRecipientStatus
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { keepPreviousPage } from '@/features/moderation-queue/utils/keep-previous-page';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import { directEmailQueryKeys } from './use-direct-emails';

const BASE_PATH = '/api/v1/admin/direct-emails';

/** Time between two reads of a send that is still running. */
export const GROUP_SEND_REFRESH_MS = 5_000;

const GroupRecipientsPageSchema = paginatedSchema(DirectEmailGroupRecipientSchema);
const StopResponseSchema = DirectEmailGroupProgressSchema.pick({ groupStatus: true });

/** The progress of a group send, and whether nothing else is going to change. */
export interface GroupSendReading extends DirectEmailGroupProgress {
    /** `false` while it runs, and until the read that follows its end. */
    readonly isSettled: boolean;
}

/** Page and result asked to the list of people. */
export interface GroupRecipientFilters {
    readonly page: number;
    readonly pageSize: number;
    readonly status?: DirectEmailGroupRecipientStatus;
}

/**
 * Whether a group send still has people to write to.
 *
 * @param input.groupStatus - State of the send.
 * @returns `true` while it waits in the queue or goes out.
 */
export function isGroupSendRunning({
    groupStatus
}: Pick<DirectEmailGroupProgress, 'groupStatus'>): boolean {
    return groupStatus === 'queued' || groupStatus === 'sending';
}

/** How a group send goes. Refreshes itself, and the people, until the send is over. */
export function useGroupSendProgress({ messageId }: { readonly messageId: string }) {
    const queryClient = useQueryClient();
    const queryKey = directEmailQueryKeys.groupProgress(messageId);
    return useQuery({
        queryKey,
        queryFn: async (): Promise<GroupSendReading> => {
            const { data } = await fetchApi({
                path: `${BASE_PATH}/${messageId}/progress`,
                route: `${BASE_PATH}/:id/progress`,
                schema: DirectEmailGroupProgressSchema
            });
            const previous = queryClient.getQueryData<GroupSendReading>(queryKey);
            if (previous && !previous.isSettled) {
                void queryClient.invalidateQueries({
                    queryKey: directEmailQueryKeys.groupRecipients(messageId)
                });
            }
            const isSettled =
                !isGroupSendRunning(data) && !(previous && isGroupSendRunning(previous));
            return { ...data, isSettled };
        },
        staleTime: 0,
        refetchInterval: ({ state }) =>
            state.data && !state.data.isSettled ? GROUP_SEND_REFRESH_MS : false,
        refetchIntervalInBackground: false
    });
}

/** One page of the people of a group send, optionally only those with one result. */
export function useGroupRecipients({
    messageId,
    filters
}: {
    readonly messageId: string;
    readonly filters: GroupRecipientFilters;
}) {
    const { page, pageSize, status } = filters;
    const queryKey = [
        ...directEmailQueryKeys.groupRecipients(messageId),
        { pageSize, status: status ?? null }
    ] as const;
    return useQuery({
        queryKey: [...queryKey, page],
        queryFn: async () => {
            const params = new URLSearchParams();
            params.set('page', String(page));
            params.set('pageSize', String(pageSize));
            if (status) params.set('status', status);
            const { data } = await fetchApi({
                path: `${BASE_PATH}/${messageId}/recipients?${params.toString()}`,
                route: `${BASE_PATH}/:id/recipients`,
                schema: GroupRecipientsPageSchema
            });
            return data;
        },
        staleTime: 0,
        placeholderData: keepPreviousPage({ queryKey })
    });
}

/**
 * Stops a group send for good. Whatever the API answers, the progress is read again: a refusal
 * means the screen was behind, and a lost answer may have stopped it.
 */
export function useStopGroupSend({ messageId }: { readonly messageId: string }) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async () => {
            const { data } = await fetchApi({
                path: `${BASE_PATH}/${messageId}/stop`,
                route: `${BASE_PATH}/:id/stop`,
                method: 'POST',
                schema: StopResponseSchema
            });
            return data;
        },
        onSettled: () =>
            Promise.all([
                queryClient.invalidateQueries({
                    queryKey: directEmailQueryKeys.groupProgress(messageId)
                }),
                queryClient.invalidateQueries({ queryKey: directEmailQueryKeys.lists() })
            ])
    });
}
