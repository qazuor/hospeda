/**
 * Referral program routes (HOS-3054).
 *
 * Public: the referral link redirect that sets the attribution cookie
 * (HOS-3056) and the referee discount offer (HOS-3104). Protected: the referrer's own view in Mi Cuenta (HOS-3058) and its
 * «seen» marker (HOS-3144).
 * Admin routes belong to HOS-3059.
 */
import { createRouter } from '../../utils/create-app';
import { protectedMyReferralsRoute } from './protected/me';
import { protectedMyRefereeDiscountRoute } from './protected/referee-discount';
import { protectedMarkMyReferralsSeenRoute } from './protected/seen';
import { publicReferralLinkRoute } from './public/link';
import { publicRefereeOfferRoute } from './public/referee-offer';

const publicRouter = createRouter();

publicRouter.route('/', publicReferralLinkRoute);
publicRouter.route('/', publicRefereeOfferRoute);

const protectedRouter = createRouter();

protectedRouter.route('/', protectedMyReferralsRoute);
protectedRouter.route('/', protectedMyRefereeDiscountRoute);
protectedRouter.route('/', protectedMarkMyReferralsSeenRoute);

export { protectedRouter as protectedReferralRoutes, publicRouter as publicReferralRoutes };
