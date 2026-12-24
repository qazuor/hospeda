/**
 * `POST /api/v1/protected/referrals/me/seen` — the referrer opened Mi cuenta >
 * Referidos (HOS-3144).
 *
 * Moves the user's «referrals last seen» marker up to the `readAt` of the
 * `GET /me` answer the page rendered, which clears the `referral_updates`
 * pending item and, from the next read on, the «nuevo» badges. A change
 * committed between that GET and this POST stays unseen. The server clamps
 * `readAt` to its own clock and never moves the marker backwards. An explicit
 * POST rather than a side effect of the GET, so a read stays a read (other
 * surfaces read `/me` too).
 *
 * - A guest answers 401 (`isGuestActor`, never `!actor.id`; error contract).
 * - A malformed body answers 400 (`MyReferralsSeenBodySchema`).
 * - Declares no `PermissionEnum`: it writes only the caller's own marker.
 */
import {
    type MyReferralsSeenBody,
    MyReferralsSeenBodySchema,
    MyReferralsSeenResponseSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { markReferralsSeen, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext, isGuestActor } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Marks the authenticated user's referrals as seen. */
export const protectedMarkMyReferralsSeenRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/me/seen',
    summary: 'Mark my referrals as seen',
    description:
        'Records that the authenticated user viewed their referrals as read at readAt, clearing the referral updates pending item.',
    tags: ['Referrals'],
    requestBody: MyReferralsSeenBodySchema,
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
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        ctx.header('Cache-Control', 'private, no-store');
        // Re-parsed here too: a POST with no JSON body never reaches the
        // request validator, and the contract is 400 for any missing readAt.
        const parsed = MyReferralsSeenBodySchema.safeParse(body);
        if (!parsed.success) {
            throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'readAt is required');
        }
        const { readAt }: MyReferralsSeenBody = parsed.data;
        const { seenAt } = await markReferralsSeen({
            userId: getActorFromContext(ctx).id,
            readAt: new Date(readAt),
            now: getClock().clock.now()
        });
        return { seenAt: seenAt.toISOString() };
    }
});
