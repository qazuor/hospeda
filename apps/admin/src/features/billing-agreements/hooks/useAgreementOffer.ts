import {
    AdminAgreementEligibilityResponseSchema,
    AdminAgreementPreviewResponseSchema,
    type AgreementCreateRequest,
    AgreementCustomerLookupResponseSchema,
    AgreementWriteResponseSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { proposalKeys } from '@/features/billing-proposals/hooks/use-proposal-queries';
import { fetchApi } from '@/lib/api/client';
import { agreementKeys } from './useAgreements';

const SHOWN_INLINE = { errorNotice: 'silent' } as const;

/** Preview and offer share the exact request, but only the latter writes. */
export function useAgreementOffer() {
    const client = useQueryClient();
    const preview = useMutation({
        mutationFn: async (body: AgreementCreateRequest) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements/preview',
                    method: 'POST',
                    body,
                    schema: AdminAgreementPreviewResponseSchema
                })
            ).data,
        meta: SHOWN_INLINE
    });
    const offer = useMutation({
        mutationFn: async (body: AgreementCreateRequest) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements',
                    method: 'POST',
                    body,
                    schema: AgreementWriteResponseSchema
                })
            ).data,
        onSuccess: () => {
            void client.invalidateQueries({ queryKey: agreementKeys.all });
        },
        // Settled, not success: a lost answer may have converted the proposal too.
        onSettled: (_data, _error, body) => {
            if (body.proposalId) void client.invalidateQueries({ queryKey: proposalKeys.all });
        },
        retry: false,
        meta: SHOWN_INLINE
    });
    const recover = useMutation({
        // Reads only. `previousId` is the agreement the customer already had before the offer:
        // finding that one again says nothing about the lost answer.
        mutationFn: async ({
            body,
            previousId
        }: {
            readonly body: AgreementCreateRequest;
            readonly previousId: string | null;
        }) => {
            let userId = body.customer.kind === 'EXISTING' ? body.customer.userId : null;
            if (body.customer.kind === 'NEW') {
                const { data } = await fetchApi({
                    path: '/api/v1/admin/billing/agreements/customers/lookup',
                    method: 'POST',
                    body: { email: body.customer.email },
                    schema: AgreementCustomerLookupResponseSchema
                });
                if (data.found) userId = data.userId;
            }
            if (!userId) return null;
            const { data } = await fetchApi({
                path: `/api/v1/admin/billing/agreements/customers/${userId}/eligibility`,
                schema: AdminAgreementEligibilityResponseSchema
            });
            const found = data.currentAgreement?.agreementId ?? null;
            return found === previousId ? null : found;
        },
        meta: SHOWN_INLINE
    });
    return { preview, offer, recover };
}
