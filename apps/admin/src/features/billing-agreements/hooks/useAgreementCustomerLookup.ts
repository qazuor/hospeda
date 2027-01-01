import { AgreementCustomerLookupResponseSchema } from '@repo/schemas';
import { useMutation } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** A read-only POST keeps customer emails out of URLs. */
export function useAgreementCustomerLookup() {
    return useMutation({
        mutationFn: async (body: { readonly email: string }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements/customers/lookup',
                    method: 'POST',
                    body,
                    schema: AgreementCustomerLookupResponseSchema
                })
            ).data,
        gcTime: 0,
        meta: { errorNotice: 'silent' }
    });
}
