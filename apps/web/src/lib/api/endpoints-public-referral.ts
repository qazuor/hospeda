/**
 * Public endpoint for the referral discount offer (HOS-3104). Kept in its own small file beside
 * the other split `endpoints-*.ts` files instead of inside the oversized `endpoints.ts`.
 */
import { type PublicRefereeOfferResponse, PublicRefereeOfferResponseSchema } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

/** Reads what the referral program offers a referee, with no session. */
export const publicReferralApi = {
    /**
     * `GET /api/v1/public/referrals/referee-offer`.
     *
     * `offer` is null when the program is off or points at no live code. The payload is parsed
     * with the shared schema, so a malformed answer is an `{ ok: false }` result.
     */
    async getRefereeOffer(): Promise<ApiResult<PublicRefereeOfferResponse>> {
        const result = await apiClient.get<unknown>({
            path: '/api/v1/public/referrals/referee-offer'
        });
        if (!result.ok) return result;
        const parsed = PublicRefereeOfferResponseSchema.safeParse(result.data);
        if (!parsed.success) {
            return {
                ok: false,
                error: {
                    status: 502,
                    message: 'Invalid referee offer response',
                    code: 'INVALID_RESPONSE'
                }
            };
        }
        return { ok: true, data: parsed.data };
    }
};
