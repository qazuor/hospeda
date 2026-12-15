/**
 * Referral program routes (HOS-3054).
 *
 * Public: the referral link redirect that sets the attribution cookie
 * (HOS-3056). Protected: the referrer's own view in Mi Cuenta (HOS-3058).
 * Admin routes belong to HOS-3059.
 */
import { createRouter } from '../../utils/create-app';
import { protectedMyReferralsRoute } from './protected/me';
import { publicReferralLinkRoute } from './public/link';

const publicRouter = createRouter();

publicRouter.route('/', publicReferralLinkRoute);

const protectedRouter = createRouter();

protectedRouter.route('/', protectedMyReferralsRoute);

export { protectedRouter as protectedReferralRoutes, publicRouter as publicReferralRoutes };
