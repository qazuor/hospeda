import { AgreementClaimLinkResponseSchema, AgreementIssueLinkResponseSchema } from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi, noContent } from '@/lib/api/client';
import { agreementKeys } from './useAgreements';

/** Recovered from ffbf59b700, limited to the actions consumed by the detail. */
export function useAgreementMutations({ agreementId }: { readonly agreementId: string }) {
    const client = useQueryClient();
    const invalidate = () => client.invalidateQueries({ queryKey: agreementKeys.all });
    const claimLink = useMutation({
        mutationFn: async () =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/customer/claim-link`,
                    method: 'POST',
                    schema: AgreementClaimLinkResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const revokeLink = useMutation({
        mutationFn: async () =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/payment-link`,
                    method: 'DELETE',
                    schema: noContent
                })
            ).data,
        onSuccess: invalidate
    });
    const issueLink = useMutation({
        // Resolve void: a bearer URL must never enter the mutation or query cache.
        mutationFn: async ({
            locale,
            onIssued
        }: {
            readonly locale: 'es' | 'en' | 'pt';
            readonly onIssued: (link: {
                url: string;
                expiresAt: string;
                locale: 'es' | 'en' | 'pt';
            }) => void;
        }) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/billing/agreements/${agreementId}/payment-link`,
                method: 'POST',
                body: { locale },
                schema: AgreementIssueLinkResponseSchema
            });
            onIssued(data);
        },
        gcTime: 0,
        onSuccess: invalidate
    });
    return { claimLink, revokeLink, issueLink };
}
