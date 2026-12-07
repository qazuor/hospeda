import type { SubscriptionPaymentsResponse } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Build the admin endpoint for the payments of one subscription. */
export function buildSubscriptionPaymentsPath({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): string {
    return `/api/v1/admin/billing-subscription/${subscriptionId}/payments`;
}

/** Prefix shared by every subscription's payments query, so one invalidation refreshes any of them. */
export const SUBSCRIPTION_PAYMENTS_QUERY_PREFIX = ['billing-subscription', 'payments'] as const;

/** Return the isolated cache key for a subscription's payments. */
export function subscriptionPaymentsQueryKey({
    subscriptionId
}: {
    readonly subscriptionId: string;
}) {
    return [...SUBSCRIPTION_PAYMENTS_QUERY_PREFIX, subscriptionId] as const;
}

/** Inputs for {@link useSubscriptionPayments}. RO-RO. */
export interface UseSubscriptionPaymentsInput {
    /** UUID of the subscription to inspect. */
    readonly subscriptionId: string;
    /** Whether the caller holds the inspection permission. */
    readonly enabled: boolean;
}

/** Read the payments of one subscription (any class) without retrying a failed read. */
export function useSubscriptionPayments({ subscriptionId, enabled }: UseSubscriptionPaymentsInput) {
    return useQuery({
        queryKey: subscriptionPaymentsQueryKey({ subscriptionId }),
        queryFn: async (): Promise<SubscriptionPaymentsResponse> => {
            const response = await fetchApi<{ data: SubscriptionPaymentsResponse }>({
                path: buildSubscriptionPaymentsPath({ subscriptionId })
            });
            return response.data.data;
        },
        enabled: enabled && subscriptionId.length > 0,
        retry: false
    });
}
