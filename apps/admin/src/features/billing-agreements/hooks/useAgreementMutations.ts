import {
    AgreementAbandonResponseSchema,
    AgreementApplyResponseSchema,
    AgreementClaimLinkResponseSchema,
    type AgreementEndInput,
    AgreementEndResponseSchema,
    AgreementIssueLinkResponseSchema,
    AgreementRealignResponseSchema,
    type AgreementVersionApplyInput,
    AgreementVersionPublicationResponseSchema,
    type AgreementVersionPublishRequest,
    AgreementWriteResponseSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi, noContent } from '@/lib/api/client';
import { agreementKeys } from './useAgreements';

/** The block that fires the act says why it failed; the global notice would repeat it, vaguer. */
const SHOWN_INLINE = { errorNotice: 'silent' } as const;

/** The acts the agreement detail offers today. */
export function useAgreementMutations({ agreementId }: { readonly agreementId: string }) {
    const client = useQueryClient();
    const invalidate = () => client.invalidateQueries({ queryKey: agreementKeys.all });
    const publish = useMutation({
        mutationFn: async (body: AgreementVersionPublishRequest) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/versions`,
                    method: 'POST',
                    body,
                    schema: AgreementVersionPublicationResponseSchema
                })
            ).data,
        onSettled: invalidate,
        meta: SHOWN_INLINE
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
        onSettled: invalidate,
        meta: SHOWN_INLINE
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
        onSettled: invalidate,
        meta: SHOWN_INLINE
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
        onSuccess: invalidate,
        meta: SHOWN_INLINE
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
        onSuccess: invalidate,
        meta: SHOWN_INLINE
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
        onSuccess: invalidate,
        meta: SHOWN_INLINE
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
        // A refusal or a lost answer means the page is out of date too.
        onSettled: invalidate,
        meta: SHOWN_INLINE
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
        // A refusal or a lost answer means the page is out of date too.
        onSettled: invalidate,
        meta: SHOWN_INLINE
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
        // A refusal or a lost answer means the page is out of date too.
        onSettled: invalidate,
        meta: SHOWN_INLINE
    });
    return { claimLink, revokeLink, issueLink, end, realign, publish, apply, abandon, withdraw };
}
