/**
 * Protected endpoint for the referrer's own view of the referral program
 * (HOS-3058). Kept beside the other split `endpoints-protected-*.ts` files
 * instead of inside the oversized `endpoints-protected.ts`.
 */
import { type MyReferralsResponse, MyReferralsResponseSchema } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** Reads the current user's referral link, referrals and reward summary. */
export const referralsApi = {
    /**
     * `GET /api/v1/protected/referrals/me`.
     *
     * The payload is parsed with the shared schema, so a malformed answer is an
     * `{ ok: false }` result instead of a shape the UI could render wrongly.
     *
     * @param input.cookieHeader - Forwarded session cookie during SSR (unused in the browser).
     */
    async getMine({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    } = {}): Promise<ApiResult<MyReferralsResponse>> {
        const result = await apiClient.getProtected<unknown>({
            path: `${PROTECTED}/referrals/me`,
            cookieHeader
        });
        if (!result.ok) return result;
        const parsed = MyReferralsResponseSchema.safeParse(result.data);
        if (!parsed.success) {
            return {
                ok: false,
                error: {
                    status: 502,
                    message: 'Invalid referrals response',
                    code: 'INVALID_RESPONSE'
                }
            };
        }
        return { ok: true, data: parsed.data };
    }
};
