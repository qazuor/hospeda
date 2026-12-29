import {
    type CommercialProposalEmailPreviewInput,
    CommercialProposalEmailPreviewInputSchema,
    CommercialProposalEmailPreviewResponseSchema
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { proposalKeys } from './use-proposal-queries';

/** Preview follows the exact current message; a stale response cannot replace newer content. */
export function useProposalEmailPreview({
    id,
    versionNumber,
    body,
    enabled = true
}: {
    readonly id: string;
    readonly versionNumber: number;
    readonly body: CommercialProposalEmailPreviewInput;
    readonly enabled?: boolean;
}) {
    return useQuery({
        queryKey: [...proposalKeys.detail({ id }), 'email-preview', versionNumber, body],
        enabled: enabled && CommercialProposalEmailPreviewInputSchema.safeParse(body).success,
        retry: false,
        queryFn: async ({ signal }) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/commercial-proposals/${encodeURIComponent(id)}/versions/${versionNumber}/email-preview`,
                route: '/api/v1/admin/commercial-proposals/:id/versions/:number/email-preview',
                method: 'POST',
                body,
                signal,
                schema: CommercialProposalEmailPreviewResponseSchema
            });
            return data;
        }
    });
}
