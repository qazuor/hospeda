import {
    type AdminAgreementDetailResponse,
    ManualPaymentRegistrationPreviewResponseSchema,
    ManualPaymentRegistrationResponseSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { agreementKeys } from './useAgreements';

const SHOWN_INLINE = { errorNotice: 'silent' } as const;

/** One open installment on the payer that owes it. */
export interface InstallmentTarget {
    readonly subscriptionId: string;
    readonly installment: NonNullable<AdminAgreementDetailResponse['openInstallment']>;
}

const registerPath = ({ subscriptionId, installment }: InstallmentTarget) =>
    `/api/v1/admin/billing-subscription/${subscriptionId}/manual-payments/${installment.manualPaymentId}/register`;

/** Uses the existing payer payment endpoints, never an agreement payment endpoint. */
export function useAgreementInstallments() {
    const client = useQueryClient();
    // A refusal means the installment changed, and a lost answer may have registered it.
    const invalidate = () => client.invalidateQueries({ queryKey: agreementKeys.all });
    const preview = useMutation({
        mutationFn: async (target: InstallmentTarget) =>
            (
                await fetchApi({
                    path: registerPath(target),
                    method: 'GET',
                    schema: ManualPaymentRegistrationPreviewResponseSchema
                })
            ).data,
        onError: invalidate,
        meta: SHOWN_INLINE
    });
    const register = useMutation({
        mutationFn: async ({
            target,
            body
        }: {
            readonly target: InstallmentTarget;
            readonly body: { readonly proofRef?: string };
        }) =>
            (
                await fetchApi({
                    path: registerPath(target),
                    method: 'POST',
                    body,
                    schema: ManualPaymentRegistrationResponseSchema
                })
            ).data,
        onSettled: invalidate,
        meta: SHOWN_INLINE
    });
    return { preview, register };
}
