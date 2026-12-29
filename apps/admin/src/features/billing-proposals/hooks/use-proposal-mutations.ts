/**
 * Writes of the commercial proposals (HOS-3300).
 *
 * Each one refreshes the list and the proposal it changed, and none is retried: a repeated
 * issue or answer is not the same request. A refusal arrives as an `ApiError` whose reason
 * `getProposalErrorKey` turns into text.
 */

import {
    type CommercialProposalCreateInput,
    CommercialProposalDraftDiscardedSchema,
    CommercialProposalDraftSavedSchema,
    type CommercialProposalDraftUpdateInput,
    type CommercialProposalIssueInput,
    type CommercialProposalLinkedUserInput,
    type CommercialProposalOutcomeInput
} from '@repo/schemas';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { proposalKeys } from './use-proposal-queries';

const PROPOSALS_PATH = '/api/v1/admin/commercial-proposals';

const ProposalRefSchema = CommercialProposalDraftSavedSchema.pick({ id: true, number: true });
const VersionRefSchema = CommercialProposalDraftSavedSchema.pick({
    id: true,
    number: true,
    versionNumber: true
});
const NewVersionSchema = CommercialProposalDraftSavedSchema.pick({
    versionNumber: true,
    updatedAt: true
});

/** The proposal a write acts on. */
interface ProposalTarget {
    readonly id: string;
}

/** The proposal a write acts on, with the body of the request. */
interface ProposalWrite<TBody> extends ProposalTarget {
    readonly body: TBody;
}

/** Refreshes the list and one proposal. */
async function refreshProposal({
    queryClient,
    id
}: {
    readonly queryClient: QueryClient;
    readonly id: string;
}): Promise<void> {
    await Promise.all([
        queryClient.invalidateQueries({ queryKey: proposalKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: proposalKeys.detail({ id }) })
    ]);
}

/** Creates a proposal with its first draft. */
export function useCreateProposal() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ body }: { readonly body: CommercialProposalCreateInput }) => {
            const { data } = await fetchApi({
                path: PROPOSALS_PATH,
                route: '/api/v1/admin/commercial-proposals',
                method: 'POST',
                body,
                schema: CommercialProposalDraftSavedSchema
            });
            return data;
        },
        retry: false,
        onSuccess: ({ id }) => refreshProposal({ queryClient, id })
    });
}

/** Replaces the open draft. An outdated `expectedUpdatedAt` answers `PROPOSAL_DRAFT_CHANGED`. */
export function useSaveProposalDraft() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id, body }: ProposalWrite<CommercialProposalDraftUpdateInput>) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/draft`,
                route: '/api/v1/admin/commercial-proposals/:id/draft',
                method: 'PUT',
                body,
                schema: CommercialProposalDraftSavedSchema
            });
            return data;
        },
        retry: false,
        onSuccess: (_, { id }) => refreshProposal({ queryClient, id })
    });
}

/** Deletes the open draft, and the proposal with it when nothing was ever issued. */
export function useDiscardProposalDraft() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id }: ProposalTarget) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/draft`,
                route: '/api/v1/admin/commercial-proposals/:id/draft',
                method: 'DELETE',
                schema: CommercialProposalDraftDiscardedSchema
            });
            return data;
        },
        retry: false,
        onSuccess: async ({ proposalDeleted }, { id }) => {
            if (!proposalDeleted) return refreshProposal({ queryClient, id });
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: proposalKeys.lists() }),
                // Asking for it again would only show a 404 before the screen leaves.
                queryClient.invalidateQueries({
                    queryKey: proposalKeys.detail({ id }),
                    refetchType: 'none'
                })
            ]);
        }
    });
}

/** Issues the open draft: it can no longer be edited and its PDF is stored. */
export function useIssueProposal() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id, body }: ProposalWrite<CommercialProposalIssueInput>) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/issue`,
                route: '/api/v1/admin/commercial-proposals/:id/issue',
                method: 'POST',
                body,
                schema: VersionRefSchema
            });
            return data;
        },
        retry: false,
        onSuccess: (_, { id }) => refreshProposal({ queryClient, id })
    });
}

/** Copies the last version into a new draft. It is also how an expired proposal is renewed. */
export function useCreateProposalVersion() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id }: ProposalTarget) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/versions`,
                route: '/api/v1/admin/commercial-proposals/:id/versions',
                method: 'POST',
                schema: NewVersionSchema
            });
            return data;
        },
        retry: false,
        onSuccess: (_, { id }) => refreshProposal({ queryClient, id })
    });
}

/** Stores the customer's answer to the latest issued version. */
export function useAnswerProposal() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id, body }: ProposalWrite<CommercialProposalOutcomeInput>) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/outcome`,
                route: '/api/v1/admin/commercial-proposals/:id/outcome',
                method: 'POST',
                body,
                schema: VersionRefSchema
            });
            return data;
        },
        retry: false,
        onSuccess: (_, { id }) => refreshProposal({ queryClient, id })
    });
}

/** Clears the stored answer. */
export function useUndoProposalAnswer() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id }: ProposalTarget) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/outcome`,
                route: '/api/v1/admin/commercial-proposals/:id/outcome',
                method: 'DELETE',
                schema: ProposalRefSchema
            });
            return data;
        },
        retry: false,
        onSuccess: (_, { id }) => refreshProposal({ queryClient, id })
    });
}

/** Links the proposal to an account, or unlinks it with `userId: null`. */
export function useLinkProposalAccount() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id, body }: ProposalWrite<CommercialProposalLinkedUserInput>) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}/linked-user`,
                route: '/api/v1/admin/commercial-proposals/:id/linked-user',
                method: 'PUT',
                body,
                schema: ProposalRefSchema
            });
            return data;
        },
        retry: false,
        onSuccess: (_, { id }) => refreshProposal({ queryClient, id })
    });
}
