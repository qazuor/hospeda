import { createRouter } from '../../../utils/create-app';
import { insightsChargesRoute } from './charges';
import { insightsCollectedRoute } from './collected';
import { insightsMovementRoute } from './movement';
import { insightsMrrRoute } from './mrr';
import { insightsTrialConversionRoute, insightsTrialsRoute } from './trials';

/** Mount point for the administrative billing insights read endpoints. */
export const adminBillingInsightsRoutes = createRouter();
adminBillingInsightsRoutes.route('/', insightsMrrRoute);
adminBillingInsightsRoutes.route('/', insightsMovementRoute);
adminBillingInsightsRoutes.route('/', insightsTrialsRoute);
adminBillingInsightsRoutes.route('/', insightsTrialConversionRoute);
adminBillingInsightsRoutes.route('/', insightsCollectedRoute);
adminBillingInsightsRoutes.route('/', insightsChargesRoute);
