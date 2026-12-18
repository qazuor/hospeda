/**
 * Protected endpoint for the referrer's own view of the referral program
 * (HOS-3058). Kept beside the other split `endpoints-protected-*.ts` files
 * instead of inside the oversized `endpoints-protected.ts`.
 */
import {
    type MyRefereeDiscountResponse,
    MyRefereeDiscountResponseSchema,
    type MyReferralsResponse,
    MyReferralsResponseSchema,
    type MyReferralsSeenResponse,
    MyReferralsSeenResponseSchema
} from '@repo/schemas';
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
    },

    /**
     * `POST /api/v1/protected/referrals/me/seen` (HOS-3144).
     *
     * Records that the referrer saw their referrals as read at `readAt` (the
     * `readAt` of the `getMine` answer the page rendered), so a change that
     * landed after that read stays unseen. Being a successful protected
     * mutation, the API client also drops the pending-items snapshot and fires
     * the stale event, so the `referral_updates` badge clears.
     *
     * @param input.readAt - `readAt` of the rendered `getMine` answer
     */
    async markSeen({
        readAt
    }: {
        readonly readAt: string;
    }): Promise<ApiResult<MyReferralsSeenResponse>> {
        const result = await apiClient.postProtected<unknown>({
            path: `${PROTECTED}/referrals/me/seen`,
            body: { readAt }
        });
        if (!result.ok) return result;
        const parsed = MyReferralsSeenResponseSchema.safeParse(result.data);
        if (!parsed.success) {
            return {
                ok: false,
                error: {
                    status: 502,
                    message: 'Invalid referrals seen response',
                    code: 'INVALID_RESPONSE'
                }
            };
        }
        return { ok: true, data: parsed.data };
    },

    /**
     * `GET /api/v1/protected/referrals/referee-discount` (HOS-3104).
     *
     * Whether the signed-in user would get the referral discount on a monthly plan bought now.
     * A guest answers 401, which callers read as "nothing to show". The payload is parsed with the
     * shared schema, so a malformed answer is an `{ ok: false }` result.
     *
     * @param input.cookieHeader - Forwarded session cookie during SSR (unused in the browser).
     */
    async getRefereeDiscount({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    } = {}): Promise<ApiResult<MyRefereeDiscountResponse>> {
        const result = await apiClient.getProtected<unknown>({
            path: `${PROTECTED}/referrals/referee-discount`,
            cookieHeader
        });
        if (!result.ok) return result;
        const parsed = MyRefereeDiscountResponseSchema.safeParse(result.data);
        if (!parsed.success) {
            return {
                ok: false,
                error: {
                    status: 502,
                    message: 'Invalid referee discount response',
                    code: 'INVALID_RESPONSE'
                }
            };
        }
        return { ok: true, data: parsed.data };
    }
};
