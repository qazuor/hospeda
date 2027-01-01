import {
    AgreementAdjustmentRequestSchema,
    AgreementAdjustmentResponseSchema,
    type AgreementAuthorizeResponse,
    AgreementAuthorizeResponseSchema,
    type AgreementContinuationPreview,
    AgreementContinuationPreviewSchema,
    AgreementContinueWithoutRequestSchema,
    AgreementContinueWithoutResponseSchema,
    AgreementInterestRequestSchema,
    AgreementInterestResponseSchema,
    type AgreementsMineResponse,
    AgreementsMineResponseSchema
} from '@repo/schemas';
import type { z } from 'zod';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** Protected continuation contents, validated before reaching the response panel. */
export type AgreementContinuation = AgreementContinuationPreview;

async function validated<T>(
    request: Promise<ApiResult<unknown>>,
    schema: z.ZodType<T>
): Promise<ApiResult<T>> {
    const result = await request;
    if (!result.ok) return result;
    const parsed = schema.safeParse(result.data);
    return parsed.success
        ? { ok: true, data: parsed.data }
        : {
              ok: false,
              error: {
                  status: 502,
                  code: 'INVALID_RESPONSE',
                  message: 'Invalid agreement response'
              }
          };
}

/** Customer agreement reads and authorization through the signed-in session. */
export const agreementsApi = {
    /** Read only the actual consequences of leaving this offered version. */
    continuationPreview({
        agreementId,
        versionId
    }: {
        readonly agreementId: string;
        readonly versionId: string;
    }) {
        return validated(
            apiClient.getProtected<unknown>({
                path: `${PROTECTED}/billing/agreements/${agreementId}/continuation-preview?versionId=${encodeURIComponent(versionId)}`
            }),
            AgreementContinuationPreviewSchema
        );
    },
    /** Send a version-local adjustment, retaining the caller's replay identity. */
    adjustment({
        agreementId,
        ...request
    }: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly requestId: string;
        readonly message: string;
    }) {
        return validated(
            apiClient.postProtected<unknown>({
                path: `${PROTECTED}/billing/agreements/${agreementId}/adjustment-requests`,
                body: AgreementAdjustmentRequestSchema.parse(request)
            }),
            AgreementAdjustmentResponseSchema
        );
    },
    /** Record interest only; this endpoint never starts payment. */
    interest({
        agreementId,
        ...request
    }: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly requestId: string;
    }) {
        return validated(
            apiClient.postProtected<unknown>({
                path: `${PROTECTED}/billing/agreements/${agreementId}/interest`,
                body: AgreementInterestRequestSchema.parse(request)
            }),
            AgreementInterestResponseSchema
        );
    },
    /** Explicitly confirmed withdrawal may still be closing a payment attempt. */
    continueWithout({
        agreementId,
        ...request
    }: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly requestId: string;
        readonly confirmed: true;
    }) {
        return validated(
            apiClient.postProtected<unknown>({
                path: `${PROTECTED}/billing/agreements/${agreementId}/continue-without`,
                body: AgreementContinueWithoutRequestSchema.parse(request)
            }),
            AgreementContinueWithoutResponseSchema
        );
    },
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
