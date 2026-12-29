/**
 * @file useInternalAccount.ts
 * Mutation for the internal test account flag (HOS-3026):
 * `PUT /api/v1/admin/users/{id}/internal-account` with `{ internal }`.
 *
 * No optimistic update: the flag decides what reaches the CRM, so the UI waits
 * for the server and then refreshes the user detail it read the state from.
 *
 * @module useInternalAccount
 */

import type { UserInternalAccountInput, UserInternalAccountResponse } from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { userQueryKeys } from './useUserQuery';

/**
 * Builds the admin path of the internal-account route for one account.
 *
 * @param input - The account's id.
 * @returns The `/api/v1/admin/users/{id}/internal-account` path.
 */
export function buildInternalAccountPath({ userId }: { readonly userId: string }): string {
    return `/api/v1/admin/users/${userId}/internal-account`;
}

/** Input of {@link useSetInternalAccountMutation}. RO-RO. */
export interface UseSetInternalAccountMutationInput {
    /** UUID of the account. */
    readonly userId: string;
}

/**
 * Sets the internal-account flag of one account to the requested state, then
 * invalidates that account's detail and the user lists.
 *
 * @param input - The account's id.
 * @returns A TanStack mutation taking {@link UserInternalAccountInput}.
 */
export function useSetInternalAccountMutation({ userId }: UseSetInternalAccountMutationInput) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (
            body: UserInternalAccountInput
        ): Promise<UserInternalAccountResponse> => {
            const response = await fetchApi<{ data: UserInternalAccountResponse }>({
                path: buildInternalAccountPath({ userId }),
                method: 'PUT',
                body
            });
            return response.data.data;
        },
        onSuccess: async () => {
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: userQueryKeys.detail(userId) }),
                queryClient.invalidateQueries({ queryKey: userQueryKeys.lists() })
            ]);
        }
    });
}
