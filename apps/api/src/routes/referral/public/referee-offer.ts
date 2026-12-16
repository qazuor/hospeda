/**
 * `GET /api/v1/public/referrals/referee-offer` (HOS-3104)
 *
 * The referee discount the referral program offers today, for pages that read
 * no session: the signup page a referral link lands on and the public plans
 * page. `offer` is null when the program is off, points at no code, or its code
 * is closed or out of its window. The value comes from the `promo_code` row the
 * program points at (G7), never from a constant.
 *
 * Not per user, so it carries no eligibility: whether a given person gets it is
 * `GET /protected/referrals/referee-discount`. Not in `PUBLIC_CACHE_ENDPOINTS`:
 * an admin repointing the program must show at once.
 */
import { PublicRefereeOfferResponseSchema } from '@repo/schemas';
import { readRefereeProgramCode } from '@repo/service-core';
import type { Context } from 'hono';
import { getClock } from '../../../utils/clock';
import { createPublicRoute } from '../../../utils/route-factory';

/** The public referee discount offer. */
export const publicRefereeOfferRoute = createPublicRoute({
    method: 'get',
    path: '/referee-offer',
    summary: 'Read the referee discount offer',
    description:
        'Returns the first-payment discount an attributed referee gets on a monthly plan, or null when the program offers none.',
    tags: ['Referrals'],
    responseSchema: PublicRefereeOfferResponseSchema,
    handler: async (ctx: Context) => {
        ctx.header('Cache-Control', 'no-store');
        const code = await readRefereeProgramCode({ now: getClock().clock.now() });
        return { offer: code?.offer ?? null };
    },
    options: {
        customRateLimit: { requests: 120, windowMs: 60000 }
    }
});
