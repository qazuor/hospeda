/**
 * `GET /api/v1/protected/referrals/me` — the referrer's own view of the
 * referral program (HOS-3058, HOS-3054 spec §7.5, AC-18, AC-19).
 *
 * - A guest answers 401. The guest actor carries a real UUID, so the gate asks
 *   `isGuestActor`, never `!actor.id` (error contract, H-165).
 * - An ineligible user answers 200 `{ eligible: false, enabled }` and no code is minted.
 *   When a commercial agreement is their only title, the answer also carries `reason:
 *   'AGREEMENT_ONLY'`, the referrals and the summary, still without a code (HOS-3437).
 * - Never cached: the answer is per user (`private, no-store`), and the
 *   `/protected/` prefix is outside every API cache list.
 */
import { MyReferralsResponseSchema, ServiceErrorCode } from '@repo/schemas';
import { getMyReferrals, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext, isGuestActor } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { env } from '../../../utils/env';
import { createProtectedRoute } from '../../../utils/route-factory';

/** The authenticated user's referral link, referrals and reward summary. */
export const protectedMyReferralsRoute = createProtectedRoute({
    method: 'get',
    path: '/me',
    summary: 'Read my referrals',
    description:
        'Returns eligibility, the referral link and code, the referrals and the reward summary of the authenticated user.',
    tags: ['Referrals'],
    responseSchema: MyReferralsResponseSchema,
    options: {
        middlewares: [
            async (ctx, next) => {
                if (isGuestActor(getActorFromContext(ctx))) {
                    throw new ServiceError(
                        ServiceErrorCode.UNAUTHORIZED,
                        'Authentication required'
                    );
                }
                await next();
            }
        ]
    },
    handler: async (ctx: Context) => {
        ctx.header('Cache-Control', 'private, no-store');
        return getMyReferrals({
            userId: getActorFromContext(ctx).id,
            siteUrl: env.HOSPEDA_SITE_URL,
            now: getClock().clock.now()
        });
    }
});
