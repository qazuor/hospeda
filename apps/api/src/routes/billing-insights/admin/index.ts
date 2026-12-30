import { createRouter } from '../../../utils/create-app';
import { insightsChargesRoute } from './charges';
import { insightsCollectedRoute } from './collected';
import { insightsExpectedRoute } from './expected';
import { insightsMovementRoute } from './movement';
import { insightsMrrRoute } from './mrr';
import { insightsProjectionRoute } from './projection';
import { insightsSubscribersRoute, insightsSubscribersSummaryRoute } from './subscribers';
import { insightsTrialConversionRoute, insightsTrialsRoute } from './trials';
import { insightsUnpaidRoute } from './unpaid';

/** Mount point for the administrative billing insights read endpoints. */
export const adminBillingInsightsRoutes = createRouter();
adminBillingInsightsRoutes.route('/', insightsMrrRoute);
adminBillingInsightsRoutes.route('/', insightsMovementRoute);
adminBillingInsightsRoutes.route('/', insightsTrialsRoute);
adminBillingInsightsRoutes.route('/', insightsTrialConversionRoute);
adminBillingInsightsRoutes.route('/', insightsCollectedRoute);
adminBillingInsightsRoutes.route('/', insightsChargesRoute);
adminBillingInsightsRoutes.route('/', insightsExpectedRoute);
adminBillingInsightsRoutes.route('/', insightsProjectionRoute);
adminBillingInsightsRoutes.route('/', insightsUnpaidRoute);
adminBillingInsightsRoutes.route('/', insightsSubscribersRoute);
adminBillingInsightsRoutes.route('/', insightsSubscribersSummaryRoute);
