import {
    AdminAgreementPreviewResponseSchema,
    AgreementAbandonResponseSchema,
    AgreementApplyResponseSchema,
    AgreementClaimLinkResponseSchema,
    type AgreementCreateRequest,
    AgreementCustomerLookupResponseSchema,
    type AgreementEndInput,
    AgreementEndResponseSchema,
    AgreementIssueLinkResponseSchema,
    AgreementRealignResponseSchema,
    type AgreementVersionApplyInput,
    AgreementVersionPublicationResponseSchema,
    type AgreementVersionTerms,
    AgreementWriteResponseSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi, noContent } from '@/lib/api/client';
import { agreementKeys } from './useAgreements';

/** Agreement writes invalidate every list, detail and customer eligibility read. */
export function useAgreementMutations({ agreementId }: { readonly agreementId: string }) {
    const client = useQueryClient();
    const invalidate = () => client.invalidateQueries({ queryKey: agreementKeys.all });
    const create = useMutation({
        mutationFn: async (body: AgreementCreateRequest) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements',
                    method: 'POST',
                    body,
                    schema: AgreementWriteResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const publish = useMutation({
        mutationFn: async (body: AgreementVersionTerms) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/versions`,
                    method: 'POST',
                    body,
                    schema: AgreementVersionPublicationResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const apply = useMutation({
        mutationFn: async ({
            versionId,
            ...body
        }: AgreementVersionApplyInput & { readonly versionId: string }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/versions/${versionId}/apply`,
                    method: 'POST',
                    body,
                    schema: AgreementApplyResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const abandon = useMutation({
        mutationFn: async ({ versionId }: { readonly versionId: string }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/versions/${versionId}/abandon`,
                    method: 'POST',
                    schema: AgreementAbandonResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const withdraw = useMutation({
        mutationFn: async () =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/withdraw`,
                    method: 'POST',
                    schema: AgreementWriteResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const end = useMutation({
        mutationFn: async (body: AgreementEndInput) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/end`,
                    method: 'POST',
                    body,
                    schema: AgreementEndResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
    const realign = useMutation({
        mutationFn: async () =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/realign-children`,
                    method: 'POST',
                    schema: AgreementRealignResponseSchema
                })
            ).data,
        onSuccess: invalidate
    });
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
        // Deliver directly to transient UI state; the mutation resolves void, even while observed.
        mutationFn: async ({
            locale,
            onIssued
        }: {
            readonly locale?: 'es' | 'en' | 'pt';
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
    return {
        create,
        publish,
        apply,
        abandon,
        withdraw,
        end,
        realign,
        claimLink,
        revokeLink,
        issueLink
    };
}

/** Read-only POST operations; previews never publish terms. */
export function useAgreementPreviews({ agreementId }: { readonly agreementId: string }) {
    const preview = useMutation({
        mutationFn: async (body: AgreementCreateRequest) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements/preview',
                    method: 'POST',
                    body,
                    schema: AdminAgreementPreviewResponseSchema
                })
            ).data
    });
    const versionPreview = useMutation({
        mutationFn: async (body: AgreementVersionTerms) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/versions/preview`,
                    method: 'POST',
                    body,
                    schema: AdminAgreementPreviewResponseSchema
                })
            ).data
    });
    const lookup = useMutation({
        mutationFn: async (body: { readonly email: string }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements/customers/lookup',
                    method: 'POST',
                    body,
                    schema: AgreementCustomerLookupResponseSchema
                })
            ).data
    });
    return { preview, versionPreview, lookup };
}
