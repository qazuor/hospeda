/**
 * What the conversion screen reads (HOS-3331): the accepted proposal and, without a linked
 * account, the account of the recipient's email (P17). It writes nothing.
 */

import {
    AgreementCustomerLookupResponseSchema,
    CommercialProposalConversionSchema
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Read once per visit: what staff already edited must not be replaced by a later read. */
const ONCE = {
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
} as const;

/** Reads the accepted proposal and resolves who the agreement is for. */
export function useProposalConversion({ id }: { readonly id: string }) {
    const conversion = useQuery({
        ...ONCE,
        queryKey: ['proposal-conversion', id],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/commercial-proposals/${encodeURIComponent(id)}/conversion`,
                    route: '/api/v1/admin/commercial-proposals/:id/conversion',
                    schema: CommercialProposalConversionSchema,
                    signal
                })
            ).data
    });
    const email = conversion.data?.customer.linkedUserId
        ? undefined
        : conversion.data?.customer.recipientEmail;
    const lookup = useQuery({
        ...ONCE,
        // Keyed by the proposal: the email travels in a body, never in a key or a URL.
        queryKey: ['proposal-conversion-customer', id],
        enabled: Boolean(email),
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/billing/agreements/customers/lookup',
                    method: 'POST',
                    body: { email },
                    schema: AgreementCustomerLookupResponseSchema,
                    signal
                })
            ).data
    });
    return { conversion, lookup };
}
