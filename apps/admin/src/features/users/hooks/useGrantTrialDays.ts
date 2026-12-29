/**
 * "Dar días" on the admin trial card (HOS-2966 OD-5): one action that extends a
 * running trial (`POST /admin/trials/extend`, T4) or reopens an expired one
 * (`POST /admin/trials/reopen`, T9).
 */

import {
    type AdminExtendTrialResponse,
    AdminExtendTrialResponseSchema,
    type AdminReopenTrialResponse,
    AdminReopenTrialResponseSchema,
    type SubscribeDestinationVerticalSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Which administrative act the dialog runs: T4 on an active trial, T9 on an expired one. */
export type GrantTrialDaysMode = 'extend' | 'reopen';

/** Input of {@link useGrantTrialDaysMutation}. */
export interface GrantTrialDaysInput {
    readonly userId: string;
    readonly vertical: (typeof SubscribeDestinationVerticalSchema.options)[number];
    readonly mode: GrantTrialDaysMode;
    readonly days: number;
    readonly reason: string;
}

/** The new end of the trial, plus the previous one. */
export type GrantTrialDaysResult = AdminExtendTrialResponse | AdminReopenTrialResponse;

/** The admin route for each mode. */
export function buildGrantTrialDaysPath({ mode }: { readonly mode: GrantTrialDaysMode }): string {
    return mode === 'extend' ? '/api/v1/admin/trials/extend' : '/api/v1/admin/trials/reopen';
}

/**
 * Posts the right route for the mode and invalidates that user's trial
 * summary queries on success, so the card shows the new end.
 *
 * @returns The TanStack Query mutation.
 */
export function useGrantTrialDaysMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            userId,
            vertical,
            mode,
            days,
            reason
        }: GrantTrialDaysInput): Promise<GrantTrialDaysResult> => {
            const response = await fetchApi<{ data: unknown }>({
                path: buildGrantTrialDaysPath({ mode }),
                method: 'POST',
                body: { userId, vertical, days, reason }
            });
            const schema =
                mode === 'extend' ? AdminExtendTrialResponseSchema : AdminReopenTrialResponseSchema;
            return schema.parse(response.data.data);
        },
        onSuccess: async (_result, { userId }) => {
            await queryClient.invalidateQueries({ queryKey: ['user-trial-summary', userId] });
        }
    });
}
