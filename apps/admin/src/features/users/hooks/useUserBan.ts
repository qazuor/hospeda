import { type UserBanInput, UserBanResponseSchema } from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';
import { userQueryKeys } from './useUserQuery';

const responseSchema = UserBanResponseSchema.extend({ banExpires: z.iso.datetime().nullable() });

/** Bans the target and refreshes all user views after the sessions are revoked. */
export function useUserBan({ userId }: { readonly userId: string }) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (body: UserBanInput) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/users/${userId}/ban`,
                method: 'POST',
                body,
                schema: responseSchema
            });
            return data;
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: userQueryKeys.all })
    });
}

/** Lifts the ban and refreshes user queries, including the mounted detail. */
export function useUserUnban({ userId }: { readonly userId: string }) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: () =>
            fetchApi({
                path: `/api/v1/admin/users/${userId}/unban`,
                method: 'POST',
                schema: responseSchema
            }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: userQueryKeys.all })
    });
}
