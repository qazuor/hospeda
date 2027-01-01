/**
 * @file useLateManualPayment.ts
 * Reads and actions for the late manual payment (MP4) section of the subscription detail
 * (B13a fila 10-bis, HOS-1640): the installments declared unpaid, the read-only confirmation
 * and the registration itself.
 *
 * @module useLateManualPayment
 */

import {
    LateManualPaymentBodySchema,
    type LateManualPaymentPreviewResponse,
    LateManualPaymentPreviewResponseSchema,
    type LateManualPaymentResponse,
    LateManualPaymentResponseSchema,
    type ManualPaymentListItem,
    ManualPaymentListResponseSchema,
    type RegisterLateManualPaymentRejection
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { agreementKeys } from '@/features/billing-agreements/hooks/useAgreements';
import { fetchApi } from '@/lib/api/client';
import { isApiError } from '@/lib/errors';
import { adminSubscriptionDetailQueryKey } from './useAdminSubscriptionDetail';

/**
 * Builds the path of a subscription's installment list.
 *
 * @param input - The subscription id.
 * @returns The administrative path.
 */
export function buildManualPaymentsPath({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): string {
    return `/api/v1/admin/billing-subscription/${encodeURIComponent(subscriptionId)}/manual-payments`;
}

/**
 * Builds the MP4 path of one installment; GET previews and POST registers.
 *
 * @param input - The subscription and installment ids.
 * @returns The administrative path.
 */
export function buildLateManualPaymentPath({
    subscriptionId,
    manualPaymentId
}: {
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
}): string {
    return `/api/v1/admin/billing-subscription/${encodeURIComponent(subscriptionId)}/manual-payments/${encodeURIComponent(manualPaymentId)}/register-late`;
}

/**
 * Query key of a subscription's installments.
 *
 * @param input - The subscription id.
 * @returns A tuple query key.
 */
export function manualPaymentsQueryKey({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): readonly unknown[] {
    return ['admin-billing-subscriptions', 'manual-payments', subscriptionId] as const;
}

type InstallmentSummary = Pick<ManualPaymentListItem, 'id' | 'periodStart' | 'status'>;

/**
 * Reads the installments of a subscription, with an optional MP4 observer filter.
 *
 * @param input - The subscription id and whether the read may run.
 * @returns A TanStack Query result with installment summaries, without proof references.
 */
export function useManualInstallments({
    subscriptionId,
    enabled,
    declaredUnpaidOnly = false
}: {
    readonly subscriptionId: string;
    readonly enabled: boolean;
    readonly declaredUnpaidOnly?: boolean;
}) {
    return useQuery({
        queryKey: manualPaymentsQueryKey({ subscriptionId }),
        queryFn: async (): Promise<readonly InstallmentSummary[]> => {
            const response = await fetchApi({
                path: buildManualPaymentsPath({ subscriptionId }),
                schema: ManualPaymentListResponseSchema
            });
            return response.data.map(({ id, periodStart, status }) => ({
                id,
                periodStart,
                status
            }));
        },
        select: declaredUnpaidOnly ? selectDeclaredUnpaid : undefined,
        enabled: enabled && subscriptionId.length > 0,
        retry: false
    });
}

const selectDeclaredUnpaid = (items: readonly InstallmentSummary[]) =>
    items.filter((item) => item.status === 'DECLARED_UNPAID');

/** Reads MP4's declared-unpaid subset without filtering the shared query cache. */
export function useDeclaredUnpaidInstallments(input: {
    readonly subscriptionId: string;
    readonly enabled: boolean;
}) {
    return useManualInstallments({ ...input, declaredUnpaidOnly: true });
}

/**
 * Query key prefix of a subscription's MP4 confirmations.
 *
 * @param input - The subscription id.
 * @returns A tuple query key.
 */
export function lateManualPaymentPreviewQueryKey({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): readonly unknown[] {
    return ['admin-billing-subscriptions', 'late-manual-payment-preview', subscriptionId] as const;
}

/** MP4 rejections that mean the screen is reading a stale installment or subscription. */
const STALE_REJECTIONS: ReadonlySet<RegisterLateManualPaymentRejection> =
    new Set<RegisterLateManualPaymentRejection>([
        'LOST_RACE',
        'MANUAL_PAYMENT_NOT_DECLARED_UNPAID',
        'MANUAL_PAYMENT_NOT_SUSPENDED'
    ]);

/**
 * Whether an MP4 error says the state moved under the screen.
 *
 * @param input - The thrown error.
 * @returns True for a stale-state rejection.
 */
export function isStaleLateManualPaymentRejection({ error }: { readonly error: unknown }): boolean {
    const payload = isApiError(error) ? error.body : null;
    const reason = (payload as { error?: { reason?: string } } | null)?.error?.reason;
    return (
        typeof reason === 'string' &&
        STALE_REJECTIONS.has(reason as RegisterLateManualPaymentRejection)
    );
}

/**
 * Reads the MP4 confirmation of one installment. Read-only: nothing is written.
 *
 * @param input - The subscription id and the selected installment, or null.
 * @returns A TanStack Query result with the confirmation.
 */
export function useLateManualPaymentPreview({
    subscriptionId,
    manualPaymentId
}: {
    readonly subscriptionId: string;
    readonly manualPaymentId: string | null;
}) {
    return useQuery({
        queryKey: [...lateManualPaymentPreviewQueryKey({ subscriptionId }), manualPaymentId],
        queryFn: async (): Promise<LateManualPaymentPreviewResponse> => {
            const response = await fetchApi({
                path: buildLateManualPaymentPath({
                    subscriptionId,
                    manualPaymentId: manualPaymentId ?? ''
                }),
                schema: LateManualPaymentPreviewResponseSchema
            });
            return response.data;
        },
        enabled: manualPaymentId !== null,
        retry: false,
        gcTime: 0
    });
}

/**
 * Registers a late manual payment (MP4) and refreshes the detail, the installment list and
 * the confirmation — also after a stale-state rejection (`LOST_RACE`, no longer declared
 * unpaid, no longer suspended), so the screen does not keep offering a gone installment.
 *
 * @param input - The subscription id.
 * @returns A TanStack Query mutation taking the installment and an optional proof reference.
 */
export function useRegisterLateManualPayment({
    subscriptionId
}: {
    readonly subscriptionId: string;
}) {
    const queryClient = useQueryClient();
    const refresh = () =>
        Promise.all([
            queryClient.invalidateQueries({ queryKey: manualPaymentsQueryKey({ subscriptionId }) }),
            queryClient.invalidateQueries({
                queryKey: lateManualPaymentPreviewQueryKey({ subscriptionId })
            }),
            queryClient.invalidateQueries({
                queryKey: adminSubscriptionDetailQueryKey({ subscriptionId })
            })
        ]);
    return useMutation({
        mutationFn: async ({
            manualPaymentId,
            proofRef
        }: {
            readonly manualPaymentId: string;
            readonly proofRef?: string;
        }): Promise<LateManualPaymentResponse> => {
            const body = LateManualPaymentBodySchema.parse(proofRef ? { proofRef } : {});
            const response = await fetchApi({
                path: buildLateManualPaymentPath({ subscriptionId, manualPaymentId }),
                method: 'POST',
                body,
                schema: LateManualPaymentResponseSchema
            });
            return response.data;
        },
        meta: { errorNotice: 'silent' },
        onSettled: async () => {
            await refresh();
            await queryClient.invalidateQueries({ queryKey: agreementKeys.all });
        }
    });
}
