import {
    AdminAgreementDetailResponseSchema,
    AdminAgreementEligibilityResponseSchema,
    type AdminAgreementListResponse,
    AdminAgreementListResponseSchema
} from '@repo/schemas';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Server-side list filters, included verbatim in the cache identity. */
export interface AgreementFilters {
    readonly page?: number;
    readonly pageSize?: number;
    readonly q?: string;
    readonly status?: AdminAgreementListResponse['items'][number]['status'];
}

/** Hierarchical identities shared by reads and invalidation. */
export const agreementKeys = {
    all: ['billing-agreements'] as const,
    lists: () => [...agreementKeys.all, 'list'] as const,
    list: (filters: AgreementFilters) => [...agreementKeys.lists(), filters] as const,
    detail: (id: string) => [...agreementKeys.all, 'detail', id] as const,
    eligibility: (userId: string) => [...agreementKeys.all, 'eligibility', userId] as const
};

/** Reads a validated, filtered page of agreements. */
export function useAgreements(filters: AgreementFilters = {}) {
    return useQuery({
        queryKey: agreementKeys.list(filters),
        queryFn: async ({ signal }) => {
            const query = new URLSearchParams();
            if (filters.page !== undefined) query.set('page', String(filters.page));
            if (filters.pageSize !== undefined) query.set('pageSize', String(filters.pageSize));
            if (filters.status !== undefined) query.set('status', filters.status);
            if (filters.q !== undefined) query.set('q', filters.q);
            return (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements?${query}`,
                    schema: AdminAgreementListResponseSchema,
                    signal
                })
            ).data;
        }
    });
}

/** Reads one agreement only when an identity is available. */
export function useAgreement({ agreementId }: { readonly agreementId: string }) {
    return useQuery({
        queryKey: agreementKeys.detail(agreementId),
        enabled: Boolean(agreementId),
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}`,
                    schema: AdminAgreementDetailResponseSchema,
                    signal
                })
            ).data
    });
}

/** The eligibility read, shared by the customer step and {@link useAgreementEligibility}. */
export const agreementEligibilityQuery = ({ userId }: { readonly userId: string }) =>
    queryOptions({
        queryKey: agreementKeys.eligibility(userId),
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/customers/${userId}/eligibility`,
                    schema: AdminAgreementEligibilityResponseSchema,
                    signal
                })
            ).data
    });

/** Shares customer eligibility between the customer and vertical wizard steps. */
export function useAgreementEligibility({ userId }: { readonly userId: string }) {
    return useQuery({ ...agreementEligibilityQuery({ userId }), enabled: Boolean(userId) });
}
