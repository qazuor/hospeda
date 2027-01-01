import { createRouter } from '../../../utils/create-app.js';
import {
    adminAbandonAgreementVersionRoute,
    adminApplyAgreementVersionRoute,
    adminEndAgreementRoute,
    adminRealignAgreementChildrenRoute,
    adminWithdrawAgreementRoute
} from './acts.js';
import {
    adminAgreementCustomerClaimRoute,
    adminLookupAgreementCustomerRoute
} from './customers.js';
import {
    adminAgreementEligibilityRoute,
    adminCreateAgreementRoute,
    adminPreviewAgreementRoute
} from './offer.js';
import { adminIssueAgreementLinkRoute, adminRevokeAgreementLinkRoute } from './payment-link.js';
import { adminPrivatePlanRoutes } from './private-plans.js';
import { adminGetAgreementRoute, adminListAgreementsRoute } from './read.js';
import {
    adminPreviewAgreementVersionRoute,
    adminPublishAgreementVersionRoute
} from './versions.js';

/**
 * Admin routes of commercial agreements (HOS-2211), administrative action 28.
 *
 * `/private-plans/*` is mounted first: a later `/:id` route of this router would
 * otherwise capture it.
 */
const router = createRouter();
router.route('/private-plans', adminPrivatePlanRoutes);
router.route('/', adminIssueAgreementLinkRoute);
router.route('/', adminRevokeAgreementLinkRoute);
router.route('/', adminLookupAgreementCustomerRoute);
router.route('/', adminAgreementCustomerClaimRoute);
router.route('/', adminAgreementEligibilityRoute);
router.route('/', adminPreviewAgreementRoute);
router.route('/', adminCreateAgreementRoute);
router.route('/', adminPreviewAgreementVersionRoute);
router.route('/', adminPublishAgreementVersionRoute);
router.route('/', adminApplyAgreementVersionRoute);
router.route('/', adminAbandonAgreementVersionRoute);
router.route('/', adminWithdrawAgreementRoute);
router.route('/', adminEndAgreementRoute);
router.route('/', adminRealignAgreementChildrenRoute);
router.route('/', adminListAgreementsRoute);
router.route('/', adminGetAgreementRoute);

export { router as adminBillingAgreementRoutes };
