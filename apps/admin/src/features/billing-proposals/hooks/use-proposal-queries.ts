/**
 * Reads of the commercial proposals (HOS-3300). With the mutations and the PDF hook, the
 * only way the proposal screens talk to the API.
 */

import {
    type CommercialProposalAdminSearch,
    CommercialProposalDetailSchema,
    CommercialProposalListItemSchema,
    type CommercialProposalLocale,
    CommercialProposalOptionsSchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchApi, paginatedSchema } from '@/lib/api/client';

const PROPOSALS_PATH = '/api/v1/admin/commercial-proposals';

const ProposalPageSchema = paginatedSchema(CommercialProposalListItemSchema);

/** Page and filters of the proposal list. */
export type ProposalFilters = Readonly<
    Pick<CommercialProposalAdminSearch, 'page' | 'pageSize' | 'status' | 'q'>
>;

const ALL = ['commercial-proposals'] as const;

/** Every query key of the proposals. */
export const proposalKeys = {
    all: ALL,
    lists: () => [...ALL, 'list'] as const,
    list: ({ page, pageSize, status, q }: ProposalFilters) =>
        [...ALL, 'list', page, pageSize, status ?? null, q ?? null] as const,
    detail: ({ id }: { readonly id: string }) => [...ALL, 'detail', id] as const,
    options: ({ locale }: { readonly locale: CommercialProposalLocale }) =>
        [...ALL, 'options', locale] as const
} as const;

/** Reads one page of the proposals, newest first. The previous page stays while it loads. */
export function useProposalList(filters: ProposalFilters) {
    return useQuery({
        queryKey: proposalKeys.list(filters),
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams({
                page: String(filters.page),
                pageSize: String(filters.pageSize)
            });
            if (filters.status) params.set('status', filters.status);
            if (filters.q) params.set('q', filters.q);
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}?${params.toString()}`,
                route: '/api/v1/admin/commercial-proposals',
                schema: ProposalPageSchema,
                signal
            });
            return data;
        }
    });
}

/** Reads a proposal with its versions, sends and catalog warnings. */
export async function readProposalDetail({
    id,
    signal
}: {
    readonly id: string;
    readonly signal?: AbortSignal;
}) {
    const { data } = await fetchApi({
        path: `${PROPOSALS_PATH}/${encodeURIComponent(id)}`,
        route: '/api/v1/admin/commercial-proposals/:id',
        schema: CommercialProposalDetailSchema,
        signal
    });
    return data;
}

/** Reads and caches the proposal detail. */
export function useProposalDetail({ id }: { readonly id: string }) {
    return useQuery({
        queryKey: proposalKeys.detail({ id }),
        queryFn: ({ signal }) => readProposalDetail({ id, signal })
    });
}

/** Reads the catalog a proposal can quote, labelled in its language and without prices. */
export function useProposalOptions({ locale }: { readonly locale: CommercialProposalLocale }) {
    return useQuery({
        queryKey: proposalKeys.options({ locale }),
        queryFn: async ({ signal }) => {
            const { data } = await fetchApi({
                path: `${PROPOSALS_PATH}/options?locale=${locale}`,
                route: '/api/v1/admin/commercial-proposals/options',
                schema: CommercialProposalOptionsSchema,
                signal
            });
            return data;
        }
    });
}
