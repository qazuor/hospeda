import {
    ManualPaymentRegistrationPreviewResponseSchema,
    ManualPaymentRegistrationResponseSchema,
    ManualUnpaidPreviewResponseSchema,
    ManualUnpaidResponseSchema,
    UnallocatedManualPaymentPreviewResponseSchema,
    UnallocatedManualPaymentResponseSchema
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { agreementKeys } from '@/features/billing-agreements/hooks/useAgreements';
import { fetchApi } from '@/lib/api/client';
import { adminSubscriptionDetailQueryKey } from './useAdminSubscriptionDetail';
import { buildManualPaymentsPath, manualPaymentsQueryKey } from './useLateManualPayment';

type ProofBody = { readonly proofRef?: string };
const registrationPreviewSchema = ManualPaymentRegistrationPreviewResponseSchema.extend({
    nextChargeAt: ManualPaymentRegistrationPreviewResponseSchema.shape.nextChargeAt.nullable()
});

/** Read and write sides of one manual payment action, backed by the API schemas. */
export type ManualInstallmentAction<Preview, Result> = {
    readonly preview: () => Promise<{ readonly data: Preview }>;
    readonly post: (body: ProofBody) => Promise<{ readonly data: Result }>;
};

/** Builds the MP1 preview and registration requests. */
export function registerInstallmentAction(input: {
    readonly subscriptionId: string;
    readonly installmentId: string;
}) {
    const path = `${buildManualPaymentsPath(input)}/${encodeURIComponent(input.installmentId)}/register`;
    return {
        preview: () => fetchApi({ path, schema: registrationPreviewSchema }),
        post: (body: ProofBody) =>
            fetchApi({
                path,
                method: 'POST',
                body,
                schema: ManualPaymentRegistrationResponseSchema
            })
    };
}

/** Builds the MP2 preview and declaration requests; the write has no body. */
export function declareUnpaidAction(input: {
    readonly subscriptionId: string;
    readonly installmentId: string;
}) {
    const path = `${buildManualPaymentsPath(input)}/${encodeURIComponent(input.installmentId)}/declare-unpaid`;
    return {
        preview: () => fetchApi({ path, schema: ManualUnpaidPreviewResponseSchema }),
        post: () => fetchApi({ path, method: 'POST', schema: ManualUnpaidResponseSchema })
    };
}

/** Builds the MP6 preview and unallocated-transfer requests. */
export function unallocatedPaymentAction(input: { readonly subscriptionId: string }) {
    const path = `${buildManualPaymentsPath(input)}/unallocated`;
    return {
        preview: () => fetchApi({ path, schema: UnallocatedManualPaymentPreviewResponseSchema }),
        post: (body: ProofBody) =>
            fetchApi({ path, method: 'POST', body, schema: UnallocatedManualPaymentResponseSchema })
    };
}

/** One write at most per opened confirmation; refreshes reads even if the response is lost. */
export function useManualInstallmentActions<Preview, Result>({
    subscriptionId,
    confirmationId,
    action,
    proofRef
}: {
    readonly subscriptionId: string;
    readonly confirmationId: string;
    readonly action: ManualInstallmentAction<Preview, Result>;
    readonly proofRef: string;
}) {
    const queryClient = useQueryClient();
    const submitted = useRef(false);
    const preview = useQuery({
        queryKey: ['manual-installment-action', subscriptionId, confirmationId],
        queryFn: async () => (await action.preview()).data,
        retry: false,
        gcTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false
    });
    const refresh = useCallback(
        () =>
            Promise.all([
                queryClient.invalidateQueries({ queryKey: agreementKeys.all }),
                queryClient.invalidateQueries({
                    queryKey: manualPaymentsQueryKey({ subscriptionId })
                }),
                queryClient.invalidateQueries({
                    queryKey: adminSubscriptionDetailQueryKey({ subscriptionId })
                }),
                queryClient.invalidateQueries({ queryKey: ['billing-insights'] })
            ]),
        [queryClient, subscriptionId]
    );
    useEffect(() => {
        if (preview.error) void refresh();
    }, [preview.error, refresh]);
    const mutation = useMutation({
        // Keep the proof out of mutation variables and keys. It goes only in the body.
        mutationFn: () => {
            const trimmed = proofRef.trim();
            return action.post(trimmed ? { proofRef: trimmed } : {}).then(({ data }) => data);
        },
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        retry: false,
        onSettled: () => void refresh()
    });

    return {
        preview,
        result: mutation.data,
        error: mutation.error,
        isError: mutation.isError,
        isPending: mutation.isPending,
        confirm: () => {
            if (submitted.current || !preview.isSuccess || preview.isFetching) return;
            submitted.current = true;
            mutation.mutate();
        }
    };
}
