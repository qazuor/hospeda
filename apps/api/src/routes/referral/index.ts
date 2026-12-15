/**
 * Referral program routes (HOS-3054).
 *
 * Public: the referral link redirect that sets the attribution cookie
 * (HOS-3056). Protected and admin routes belong to HOS-3058 / HOS-3059.
 */
import { createRouter } from '../../utils/create-app';
import { publicReferralLinkRoute } from './public/link';

const publicRouter = createRouter();

publicRouter.route('/', publicReferralLinkRoute);

export { publicRouter as publicReferralRoutes };
