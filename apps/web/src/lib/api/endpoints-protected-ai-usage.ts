/**
 * Protected endpoint for the monthly AI quota balances (HOS-2674).
 *
 * Kept beside `endpoints-protected-addons.ts` instead of inside the (already
 * oversized) `endpoints-protected.ts`.
 */
import { type AiUsageResponse, AiUsageResponseSchema, type AiUsageScope } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** Reads how much of each metered AI quota the current actor has used this month. */
export const aiUsageApi = {
    /**
     * `GET /api/v1/protected/users/me/ai-usage?scope=`.
     *
     * The payload is parsed with the shared schema, so a malformed answer is an
     * `{ ok: false }` result instead of a shape the UI could render wrongly.
     *
     * @param input.scope - `tourist` (chat + search) or `owner` (chat per vertical).
     * @param input.cookieHeader - Forwarded session cookie during SSR.
     */
    async getMine({
        scope,
        cookieHeader
    }: {
        readonly scope: AiUsageScope;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<AiUsageResponse>> {
        const result = await apiClient.getProtected<unknown>({
            path: `${PROTECTED}/users/me/ai-usage`,
            params: { scope },
            cookieHeader
        });
        if (!result.ok) return result;
        const parsed = AiUsageResponseSchema.safeParse(result.data);
        if (!parsed.success) {
            return {
                ok: false,
                error: {
                    status: 502,
                    message: 'Invalid ai-usage response',
                    code: 'INVALID_RESPONSE'
                }
            };
        }
        return { ok: true, data: parsed.data };
    }
};
