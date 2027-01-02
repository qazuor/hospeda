import {
    type CreatePrivatePlanRequest,
    PrivatePlanListResponseSchema,
    PrivatePlanOptionsResponseSchema,
    PrivatePlanWriteResponseSchema,
    type PublishPrivatePlanVersionRequest,
    type Vertical
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

const keys = ['agreement-private-plans'] as const;
const SHOWN_INLINE = { errorNotice: 'silent' } as const;

/** Agreement-only reads: no dependency on the maintenance-only public catalog endpoint. */
export function usePrivatePlans({ vertical }: { readonly vertical?: Vertical } = {}) {
    return useQuery({
        queryKey: [...keys, 'list', vertical],
        // A prefilled wizard decides "no longer offered" over a catalog read now.
        refetchOnMount: 'always',
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/private-plans${vertical ? `?vertical=${vertical}` : ''}`,
                    schema: PrivatePlanListResponseSchema,
                    signal
                })
            ).data
    });
}

/** Only server-approved base versions and complement products for this vertical. */
export function usePrivatePlanOptions({ vertical }: { readonly vertical: Vertical }) {
    return useQuery({
        queryKey: [...keys, 'options', vertical],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/private-plans/options?vertical=${vertical}`,
                    schema: PrivatePlanOptionsResponseSchema,
                    signal
                })
            ).data
    });
}

/** Writes invalidate reads without turning a failed reread into a failed publication. */
export function usePrivatePlanWrites() {
    const client = useQueryClient();
    const invalidate = () => {
        void client.invalidateQueries({ queryKey: keys });
    };
    const create = useMutation({
        mutationFn: async (body: CreatePrivatePlanRequest) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements/private-plans',
                    method: 'POST',
                    body,
                    schema: PrivatePlanWriteResponseSchema
                })
            ).data,
        onSuccess: invalidate,
        meta: SHOWN_INLINE
    });
    const publish = useMutation({
        mutationFn: async ({
            planId,
            body
        }: {
            planId: string;
            body: PublishPrivatePlanVersionRequest;
        }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/private-plans/${planId}/versions`,
                    method: 'POST',
                    body,
                    schema: PrivatePlanWriteResponseSchema
                })
            ).data,
        onSuccess: invalidate,
        meta: SHOWN_INLINE
    });
    return { create, publish };
}
