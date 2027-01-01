import {
    ManualPaymentRegistrationPreviewResponseSchema,
    ManualPaymentRegistrationResponseSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { isApiError } from '@/lib/errors';
import { agreementKeys } from './useAgreements';

const SHOWN_INLINE = { errorNotice: 'silent' } as const;

/** Uses the existing payer payment endpoints, never an agreement payment endpoint. */
export function useAgreementInstallments({
    subscriptionId,
    manualPaymentId
}: {
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
}) {
    const client = useQueryClient();
    const invalidate = () => client.invalidateQueries({ queryKey: agreementKeys.all });
    // All conflicts need a fresh installment and version, including NOT_LIVE/NOT_OFFERED.
    const onError = async (error: unknown) => {
        if (isApiError(error) && error.status === 409) await invalidate();
    };
    const preview = useMutation({
        mutationFn: async () =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing-subscription/${subscriptionId}/manual-payments/${manualPaymentId}/register`,
                    method: 'GET',
                    schema: ManualPaymentRegistrationPreviewResponseSchema
                })
            ).data,
        onError,
        meta: SHOWN_INLINE
    });
    const register = useMutation({
        mutationFn: async (body: { readonly proofRef?: string }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing-subscription/${subscriptionId}/manual-payments/${manualPaymentId}/register`,
                    method: 'POST',
                    body,
                    schema: ManualPaymentRegistrationResponseSchema
                })
            ).data,
        onSuccess: invalidate,
        onError,
        meta: SHOWN_INLINE
    });
    return { preview, register };
}
