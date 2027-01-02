import {
    type AdminSubscriptionPlanChangeOptionsResponse,
    type AdminSubscriptionPlanChangeResponse,
    type SubscriptionPlanChangePreviewResponse,
    SubscriptionPlanChangePreviewResponseSchema
} from '@repo/schemas';
import { useMutation, useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import type { KeepSelection } from '../keep-selection';

export interface PlanChangeInspection {
    readonly status: string;
    readonly billingOptionId: string | null;
    readonly subject?: {
        readonly id: string;
        readonly displayName?: string;
        readonly email?: string;
    };
    readonly currentPlan?: {
        readonly planName: string;
        readonly planSlug: string;
        readonly versionLabel?: string;
        readonly cycle: string;
    };
}

export function planChangeOptionsPath(subscriptionId: string): string {
    return `/api/v1/admin/billing-subscription/${subscriptionId}/plan-change-options`;
}

export function planChangePreviewPath(input: {
    readonly subscriptionId: string;
    readonly billingOptionId: string;
}): string {
    return `/api/v1/admin/billing-subscription/${input.subscriptionId}/plan-change-preview?billingOptionId=${input.billingOptionId}`;
}

/** What the chosen option leaves to choose, as the server will validate it (HOS-55). */
export function useBillingPlanChangePreview(input: {
    readonly subscriptionId: string;
    readonly billingOptionId: string;
    readonly enabled: boolean;
}) {
    const { subscriptionId, billingOptionId, enabled } = input;
    return useQuery({
        queryKey: ['billing-subscription', 'plan-change-preview', subscriptionId, billingOptionId],
        enabled,
        retry: false,
        queryFn: async (): Promise<SubscriptionPlanChangePreviewResponse> => {
            const { data } = await fetchApi({
                path: planChangePreviewPath({ subscriptionId, billingOptionId }),
                route: '/api/v1/admin/billing-subscription/:id/plan-change-preview',
                schema: SubscriptionPlanChangePreviewResponseSchema
            });
            return data;
        }
    });
}

export function useBillingPlanChangeData(subscriptionId: string, enabled: boolean) {
    return useQuery({
        queryKey: ['billing-subscription', 'plan-change-options', subscriptionId],
        enabled,
        retry: false,
        queryFn: async () => {
            const [inspection, options] = await Promise.all([
                fetchApi<{ data: PlanChangeInspection }>({
                    path: `/api/v1/admin/billing-subscription/${subscriptionId}`
                }),
                fetchApi<{ data: AdminSubscriptionPlanChangeOptionsResponse }>({
                    path: planChangeOptionsPath(subscriptionId)
                })
            ]);
            return { inspection: inspection.data.data, options: options.data.data };
        }
    });
}

export function useBillingPlanChangeAction() {
    return useMutation({
        mutationFn: async (input: {
            readonly subscriptionId: string;
            readonly billingOptionId: string;
            readonly expectedStatus: 'ACTIVE';
            /**
             * Sent on every immediate change, `{}` when there is nothing to choose; on a downgrade
             * that waits for the period end, only when something is ticked (HOS-55).
             */
            readonly keepSelection?: KeepSelection;
            readonly note?: string;
        }): Promise<AdminSubscriptionPlanChangeResponse> => {
            const response = await fetchApi<{ data: AdminSubscriptionPlanChangeResponse }>({
                path: `/api/v1/admin/billing-subscription/${input.subscriptionId}/plan-change`,
                method: 'POST',
                body: {
                    billingOptionId: input.billingOptionId,
                    expectedStatus: input.expectedStatus,
                    confirmed: true,
                    ...(input.keepSelection ? { keepSelection: input.keepSelection } : {}),
                    ...(input.note ? { note: input.note } : {})
                }
            });
            return response.data.data;
        },
        meta: { errorNotice: 'silent' }
    });
}
