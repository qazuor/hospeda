import {
    type AgreementLinkAuthorizeResponse,
    AgreementLinkAuthorizeResponseSchema,
    type AgreementLinkResolveResponse,
    AgreementLinkResolveResponseSchema
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PUBLIC = '/api/v1/public';

/** Bearer-link operations. Tokens travel only in POST bodies, never in URLs or logs. */
export const agreementLinksApi = {
    /** Resolve a link without consuming it. */
    async resolve(input: {
        readonly token: string;
    }): Promise<ApiResult<AgreementLinkResolveResponse>> {
        const result = await apiClient.post<unknown>({
            path: `${PUBLIC}/billing/agreement-links/resolve`,
            body: input
        });
        if (!result.ok) return result;
        const parsed = AgreementLinkResolveResponseSchema.safeParse(result.data);
        return parsed.success
            ? { ok: true, data: parsed.data }
            : {
                  ok: false,
                  error: {
                      status: 502,
                      code: 'INVALID_RESPONSE',
                      message: 'Invalid agreement link response'
                  }
              };
    },
    /** Start or reuse the checkout associated with a card agreement link. */
    async authorize(input: {
        readonly token: string;
        readonly payerEmail?: string;
    }): Promise<ApiResult<AgreementLinkAuthorizeResponse>> {
        const result = await apiClient.post<unknown>({
            path: `${PUBLIC}/billing/agreement-links/authorize`,
            body: input
        });
        if (!result.ok) return result;
        const parsed = AgreementLinkAuthorizeResponseSchema.safeParse(result.data);
        return parsed.success
            ? { ok: true, data: parsed.data }
            : {
                  ok: false,
                  error: {
                      status: 502,
                      code: 'INVALID_RESPONSE',
                      message: 'Invalid agreement link authorization response'
                  }
              };
    }
};
