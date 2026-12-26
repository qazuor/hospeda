import { createRouter } from '../../../utils/create-app.js';
import { adminPrivatePlanRoutes } from './private-plans.js';

/**
 * Admin routes of commercial agreements (HOS-2211), administrative action 28.
 *
 * `/private-plans/*` is mounted first: a later `/:id` route of this router would
 * otherwise capture it.
 */
const router = createRouter();
router.route('/private-plans', adminPrivatePlanRoutes);

export { router as adminBillingAgreementRoutes };
