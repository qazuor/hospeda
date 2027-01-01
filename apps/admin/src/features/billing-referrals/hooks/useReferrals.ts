import type {
    AdminReferral,
    AdminReferralProgram,
    AdminReferralProgramUpdate,
    AdminReferralRewardResolveResponse,
    AdminReferralRewardVoidResponse,
    AdminReferralVoidResponse,
    ReferralStatus
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

const BASE = '/api/v1/admin/billing/referrals';

/** One page of the admin referral list. */
export type ReferralListResponse = {
    readonly items: AdminReferral[];
    readonly pagination: {
        readonly page: number;
        readonly pageSize: number;
        readonly total: number;
        readonly totalPages: number;
    };
};

const referralsQueryKey = ['billing-referrals'] as const;
const programQueryKey = ['billing-referral-program'] as const;

/** Reads one page of referrals, optionally filtered by status and referrer. */
export function useReferrals({
    page,
    pageSize,
    status,
    referrerUserId
}: {
    readonly page: number;
    readonly pageSize: number;
    readonly status?: ReferralStatus;
    readonly referrerUserId?: string;
}) {
    return useQuery({
        queryKey: [...referralsQueryKey, page, pageSize, status ?? null, referrerUserId ?? null],
        queryFn: async (): Promise<ReferralListResponse> => {
            const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
            if (status) params.set('status', status);
            if (referrerUserId) params.set('referrerUserId', referrerUserId);
            const response = await fetchApi<{ data: ReferralListResponse }>({
                path: `${BASE}?${params.toString()}`
            });
            return response.data.data;
        },
        retry: false
    });
}

/** Voids a referral with a required note, then refreshes the list. */
export function useVoidReferralMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({
            referralId,
            reason
        }: {
            readonly referralId: string;
            readonly reason: string;
        }): Promise<AdminReferralVoidResponse> => {
            const response = await fetchApi<{ data: AdminReferralVoidResponse }>({
                path: `${BASE}/${referralId}/void`,
                method: 'POST',
                body: { reason }
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: referralsQueryKey })
    });
}

/** Voids a pending reward with an optional note, then refreshes the list. */
export function useVoidReferralRewardMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({
            rewardId,
            reason
        }: {
            readonly rewardId: string;
            readonly reason?: string;
        }): Promise<AdminReferralRewardVoidResponse> => {
            const response = await fetchApi<{ data: AdminReferralRewardVoidResponse }>({
                path: `${BASE}/rewards/${rewardId}/void`,
                method: 'POST',
                body: reason ? { reason } : {}
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: referralsQueryKey })
    });
}

/** The two operator actions on a stuck reward (HOS-3105). */
export type StuckReferralRewardOperation = 'mark-applied' | 'retry';

/**
 * Resolves a stuck reward by marking it applied or by retrying it, with a
 * required reason, then refreshes the list.
 */
export function useResolveStuckReferralRewardMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({
            rewardId,
            operation,
            reason
        }: {
            readonly rewardId: string;
            readonly operation: StuckReferralRewardOperation;
            readonly reason: string;
        }): Promise<AdminReferralRewardResolveResponse> => {
            const response = await fetchApi<{ data: AdminReferralRewardResolveResponse }>({
                path: `${BASE}/rewards/${rewardId}/${operation}`,
                method: 'POST',
                body: { reason }
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: referralsQueryKey })
    });
}

/** Reads the program values. */
export function useReferralProgram() {
    return useQuery({
        queryKey: programQueryKey,
        queryFn: async (): Promise<AdminReferralProgram> => {
            const response = await fetchApi<{ data: AdminReferralProgram }>({
                path: `${BASE}/program`
            });
            return response.data.data;
        },
        retry: false
    });
}

/**
 * Saves the changed program values with the `updatedAt` the editor loaded. A stale
 * `expectedUpdatedAt` is answered 409, so the caller decides how to reload.
 */
export function useUpdateReferralProgramMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (body: AdminReferralProgramUpdate): Promise<AdminReferralProgram> => {
            const response = await fetchApi<{ data: AdminReferralProgram }>({
                path: `${BASE}/program`,
                method: 'PATCH',
                body
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSettled: () => queryClient.invalidateQueries({ queryKey: programQueryKey })
    });
}
