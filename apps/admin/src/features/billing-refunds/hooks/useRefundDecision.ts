/**
 * @file useRefundDecision.ts
 * Mutations for administrative action 13: confirm a requested refund (RF2) or decline it (RF5).
 *
 * @module useRefundDecision
 */

import type { RefundConfirmationResponse, RefundDeclineResponse } from '@repo/schemas';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { SUBSCRIPTION_OPEN_REFUNDS_QUERY_PREFIX } from '../../billing-revocation/hooks/useSubscriptionOpenRefunds';

/**
 * Builds the path of one action 13 decision.
 *
 * @param input - The refund and the decision.
 * @returns The exact administrative path.
 */
export function buildRefundDecisionPath({
    refundId,
    decision
}: {
    readonly refundId: string;
    readonly decision: 'confirm' | 'decline';
}): string {
    return `/api/v1/admin/billing-refunds/${refundId}/${decision}`;
}

/**
 * Refreshes what a refund decision can change: the reconciliation lists (a settled refund can open
 * the lift of its mark) and the open refunds of every subscription screen, where a confirmed or
 * declined refund must stop showing as open (HOS-2786).
 */
async function invalidateAfterDecision(queryClient: QueryClient): Promise<void> {
    await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['billing-reconciliation'] }),
        queryClient.invalidateQueries({ queryKey: SUBSCRIPTION_OPEN_REFUNDS_QUERY_PREFIX })
    ]);
}

/**
 * Confirms a requested refund so it is sent to the provider, then refreshes the reconciliation
 * lists and the open refunds of subscriptions.
 *
 * @returns A TanStack Query mutation taking the refund id.
 */
export function useConfirmRefundMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({
            refundId
        }: {
            readonly refundId: string;
        }): Promise<RefundConfirmationResponse> => {
            const response = await fetchApi<{ data: RefundConfirmationResponse }>({
                path: buildRefundDecisionPath({ refundId, decision: 'confirm' }),
                method: 'POST',
                body: { confirmed: true }
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => invalidateAfterDecision(queryClient)
    });
}

/**
 * Declines an open refund (RF5) without touching its payment, then refreshes the reconciliation
 * lists.
 *
 * @returns A TanStack Query mutation taking the refund id.
 */
export function useDeclineRefundMutation() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({
            refundId
        }: {
            readonly refundId: string;
        }): Promise<RefundDeclineResponse> => {
            const response = await fetchApi<{ data: RefundDeclineResponse }>({
                path: buildRefundDecisionPath({ refundId, decision: 'decline' }),
                method: 'POST',
                body: { declined: true }
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => invalidateAfterDecision(queryClient)
    });
}
