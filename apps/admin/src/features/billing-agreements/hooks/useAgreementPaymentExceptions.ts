import {
    ManualUnpaidPreviewResponseSchema,
    ManualUnpaidResponseSchema,
    UnallocatedManualPaymentPreviewResponseSchema,
    UnallocatedManualPaymentResponseSchema
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { agreementKeys } from './useAgreements';

/** An exception is bound to the payer and installment selected when opening the confirmation. */
export type PaymentExceptionTarget = { readonly subscriptionId: string } & (
    | { readonly action: 'unpaid'; readonly manualPaymentId: string }
    | { readonly action: 'unallocated' }
);

function path(target: PaymentExceptionTarget) {
    return target.action === 'unpaid'
        ? `/api/v1/admin/billing-subscription/${target.subscriptionId}/manual-payments/${target.manualPaymentId}/declare-unpaid`
        : `/api/v1/admin/billing-subscription/${target.subscriptionId}/manual-payments/unallocated`;
}

/** Reads the authoritative effect before permitting either irreversible money act. */
export function useAgreementPaymentExceptionPreview({
    target
}: {
    readonly target: PaymentExceptionTarget | null;
}) {
    return useQuery({
        queryKey: ['agreement-payment-exception', target],
        enabled: target !== null,
        retry: false,
        queryFn: async () => {
            if (!target) throw new Error('Missing payment target');
            return target.action === 'unpaid'
                ? (
                      await fetchApi({
                          path: path(target),
                          schema: ManualUnpaidPreviewResponseSchema
                      })
                  ).data
                : (
                      await fetchApi({
                          path: path(target),
                          schema: UnallocatedManualPaymentPreviewResponseSchema
                      })
                  ).data;
        }
    });
}

/** Confirms the selected exception and rereads every affected surface, also on refusal. */
export function useAgreementPaymentExceptionMutation() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: async (selected: PaymentExceptionTarget) =>
            selected.action === 'unpaid'
                ? (
                      await fetchApi({
                          path: path(selected),
                          method: 'POST',
                          schema: ManualUnpaidResponseSchema
                      })
                  ).data
                : (
                      await fetchApi({
                          path: path(selected),
                          method: 'POST',
                          body: {},
                          schema: UnallocatedManualPaymentResponseSchema
                      })
                  ).data,
        meta: { errorNotice: 'silent' },
        onSettled: async () => {
            await client.invalidateQueries({ queryKey: agreementKeys.all });
            await client.invalidateQueries({ queryKey: ['admin-billing-subscriptions'] });
            await client.invalidateQueries({ queryKey: ['agreement-payment-exception'] });
        }
    });
}
