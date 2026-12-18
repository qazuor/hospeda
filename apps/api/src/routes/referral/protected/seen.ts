/**
 * `POST /api/v1/protected/referrals/me/seen` — the referrer opened Mi cuenta >
 * Referidos (HOS-3144).
 *
 * Moves the user's «referrals last seen» marker to now, which clears the
 * `referral_updates` pending item and, from the next read on, the «nuevo»
 * badges. The page island calls it AFTER `GET /me`, so that read still flagged
 * what changed since the previous visit. An explicit POST rather than a side
 * effect of the GET, so a read stays a read (other surfaces read `/me` too).
 *
 * - A guest answers 401 (`isGuestActor`, never `!actor.id`; error contract).
 * - Declares no `PermissionEnum`: it writes only the caller's own marker.
 * - No body; idempotent apart from the instant it records.
 */
import { MyReferralsSeenResponseSchema, ServiceErrorCode } from '@repo/schemas';
import { markReferralsSeen, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext, isGuestActor } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Marks the authenticated user's referrals as seen. */
export const protectedMarkMyReferralsSeenRoute = createProtectedRoute({
    method: 'post',
    path: '/me/seen',
    summary: 'Mark my referrals as seen',
    description:
        'Records that the authenticated user viewed their referrals now, clearing the referral updates pending item.',
    tags: ['Referrals'],
    responseSchema: MyReferralsSeenResponseSchema,
    successStatusCode: 200,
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
        ],
        customRateLimit: { requests: 30, windowMs: 60000 }
    },
    handler: async (ctx: Context) => {
        ctx.header('Cache-Control', 'private, no-store');
        const { seenAt } = await markReferralsSeen({
            userId: getActorFromContext(ctx).id,
            now: getClock().clock.now()
        });
        return { seenAt: seenAt.toISOString() };
    }
});
