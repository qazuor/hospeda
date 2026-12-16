import { createRouter } from '../../../utils/create-app';
import { adminListReferralsRoute } from './list';
import { adminGetReferralProgramRoute, adminUpdateReferralProgramRoute } from './program';
import {
    adminMarkStuckReferralRewardAppliedRoute,
    adminRetryStuckReferralRewardRoute
} from './stuck';
import { adminVoidReferralRewardRoute, adminVoidReferralRoute } from './void';

const router = createRouter();
router.route('/', adminListReferralsRoute);
router.route('/', adminGetReferralProgramRoute);
router.route('/', adminUpdateReferralProgramRoute);
router.route('/', adminVoidReferralRewardRoute);
router.route('/', adminMarkStuckReferralRewardAppliedRoute);
router.route('/', adminRetryStuckReferralRewardRoute);
router.route('/', adminVoidReferralRoute);

export { router as adminBillingReferralRoutes };
