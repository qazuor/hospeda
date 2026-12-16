/**
 * `GET /api/v1/protected/referrals/referee-discount` (HOS-3104)
 *
 * Whether the signed-in user gets the referral program's referee discount on a
 * monthly plan bought now, and what it is. Read by the plans and checkout
 * island (the pages themselves stay session-blind).
 *
 * - A guest answers 401 (`isGuestActor`, never `!actor.id`).
 * - `eligible` is true for the referee of a referral that is not voided, with no
 *   paid subscription yet, while the program offers a live code. The checkout
 *   applies the discount to a monthly plan only; annual plans get nothing.
 * - Never cached: the answer is per user.
 */
import { MyRefereeDiscountResponseSchema, ServiceErrorCode } from '@repo/schemas';
import { readMyRefereeDiscount, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext, isGuestActor } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createProtectedRoute } from '../../../utils/route-factory';

/** The authenticated user's referee discount. */
export const protectedMyRefereeDiscountRoute = createProtectedRoute({
    method: 'get',
    path: '/referee-discount',
    summary: 'Read my referee discount',
    description:
        'Returns whether the authenticated user gets the referee first-payment discount on a monthly plan, and the discount.',
    tags: ['Referrals'],
    responseSchema: MyRefereeDiscountResponseSchema,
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
        return readMyRefereeDiscount({
            userId: getActorFromContext(ctx).id,
            now: getClock().clock.now()
        });
    }
});
