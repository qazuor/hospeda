import {
    type AgreementAuthorizeResponse,
    AgreementAuthorizeResponseSchema,
    type AgreementsMineResponse,
    AgreementsMineResponseSchema
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** Customer agreement reads and authorization through the signed-in session. */
export const agreementsApi = {
    /** Read the signed-in customer's agreed-plan cards. */
    async mine({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    } = {}): Promise<ApiResult<AgreementsMineResponse>> {
        const result = await apiClient.getProtected<unknown>({
            path: `${PROTECTED}/billing/agreements/mine`,
            cookieHeader
        });
        if (!result.ok) return result;
        const parsed = AgreementsMineResponseSchema.safeParse(result.data);
        return parsed.success
            ? { ok: true, data: parsed.data }
            : {
                  ok: false,
                  error: {
                      status: 502,
                      code: 'INVALID_RESPONSE',
                      message: 'Invalid agreements response'
                  }
              };
    },
    /** Record that the welcome of an activated agreement was shown. */
    welcomeSeen({ agreementId }: { readonly agreementId: string }): Promise<ApiResult<unknown>> {
        return apiClient.postProtected<unknown>({
            path: `${PROTECTED}/billing/agreements/${agreementId}/welcome-seen`,
            body: {}
        });
    },
    /** Authorize the offered card agreement, optionally replacing the declared payer email. */
    async authorize(input: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly payerEmail?: string;
    }): Promise<ApiResult<AgreementAuthorizeResponse>> {
        const { agreementId, ...body } = input;
        const result = await apiClient.postProtected<unknown>({
            path: `${PROTECTED}/billing/agreements/${agreementId}/authorize`,
            body
        });
        if (!result.ok) return result;
        const parsed = AgreementAuthorizeResponseSchema.safeParse(result.data);
        return parsed.success
            ? { ok: true, data: parsed.data }
            : {
                  ok: false,
                  error: {
                      status: 502,
                      code: 'INVALID_RESPONSE',
                      message: 'Invalid agreement authorization response'
                  }
              };
    }
};
