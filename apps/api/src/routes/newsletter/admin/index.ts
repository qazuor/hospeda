/**
 * Admin newsletter routes barrel (SPEC-101 T-101-27 + T-101-28).
 *
 * Mounts all admin campaign endpoints (CRUD + actions + metrics) and the
 * subscriber list/stats endpoints under a single Hono router.
 *
 * All routes are exposed under `/api/v1/admin/newsletter` (prefix added by
 * the top-level `apps/api/src/routes/index.ts` registration).
 *
 * @module routes/newsletter/admin/index
 */

import { createRouter } from '../../../utils/create-app';
import {
    adminCampaignAudienceCountRoute,
    adminCampaignErrorsRoute,
    adminCampaignMetricsRoute,
    adminCancelCampaignRoute,
    adminCreateCampaignRoute,
    adminDeleteCampaignRoute,
    adminGetCampaignRoute,
    adminListCampaignsRoute,
    adminResolvePreviewCampaignRoute,
    adminSendCampaignRoute,
    adminTestSendCampaignRoute,
    adminUpdateCampaignRoute
} from './campaigns';
import { adminDynamicSourcesRoute } from './dynamic-sources';
import {
    adminActivateScheduleRoute,
    adminEndScheduleRoute,
    adminPauseScheduleRoute,
    adminResumeScheduleRoute,
    adminSkipNextScheduleRoute,
    adminSkipUntilScheduleRoute
} from './schedule-controls';
import { adminGetScheduleRunRoute, adminListScheduleRunsRoute } from './schedule-runs';
import {
    adminScheduleCalendarRoute,
    adminScheduleTestSendRoute,
    adminSimulateScheduleRoute
} from './schedule-simulation';
import {
    adminCreateScheduleRoute,
    adminCreateScheduleVersionRoute,
    adminDuplicateScheduleRoute,
    adminGetScheduleRoute,
    adminGetScheduleVersionRoute,
    adminListSchedulesRoute,
    adminListScheduleVersionsRoute,
    adminRenameScheduleRoute,
    adminScheduleConfigRoute,
    adminScheduleRecurrenceRoute
} from './schedules';
import { adminListSubscribersRoute, adminSubscribersStatsRoute } from './subscribers';
import { adminSubscribersByPreferenceRoute } from './subscribers-by-preference';

/**
 * Admin newsletter router.
 *
 * Route mount order matters for Hono's path resolution:
 * 1. `subscribers/stats` BEFORE `subscribers` (more-specific path first).
 * 2. `campaigns/{id}/test-send` / `send` / `cancel` / `metrics` / `errors`
 *    BEFORE `campaigns/{id}` so the action segments are not consumed as an id.
 */
export const newsletterAdminRoutes = createRouter()
    .route('/', adminDynamicSourcesRoute)
    .route('/', adminResolvePreviewCampaignRoute)
    // Literal and nested schedule paths before /schedules/{id}.
    .route('/', adminScheduleConfigRoute)
    .route('/', adminListSchedulesRoute)
    .route('/', adminCreateScheduleRoute)
    .route('/', adminScheduleRecurrenceRoute)
    .route('/', adminGetScheduleVersionRoute)
    .route('/', adminListScheduleVersionsRoute)
    .route('/', adminCreateScheduleVersionRoute)
    .route('/', adminGetScheduleRunRoute)
    .route('/', adminListScheduleRunsRoute)
    .route('/', adminScheduleTestSendRoute)
    .route('/', adminSimulateScheduleRoute)
    .route('/', adminScheduleCalendarRoute)
    .route('/', adminActivateScheduleRoute)
    .route('/', adminResumeScheduleRoute)
    .route('/', adminDuplicateScheduleRoute)
    .route('/', adminPauseScheduleRoute)
    .route('/', adminSkipNextScheduleRoute)
    .route('/', adminSkipUntilScheduleRoute)
    .route('/', adminEndScheduleRoute)
    .route('/', adminGetScheduleRoute)
    .route('/', adminRenameScheduleRoute)
    // ── Subscriber routes ──────────────────────────────────────────────────
    // /api/v1/admin/newsletter/subscribers/by-preference (most specific first — SPEC-155 T-007)
    .route('/', adminSubscribersByPreferenceRoute)
    // /api/v1/admin/newsletter/subscribers/stats (more specific first)
    .route('/', adminSubscribersStatsRoute)
    // /api/v1/admin/newsletter/subscribers
    .route('/', adminListSubscribersRoute)

    // ── Campaign list + create ─────────────────────────────────────────────
    // /api/v1/admin/newsletter/campaigns
    .route('/', adminListCampaignsRoute)
    .route('/', adminCreateCampaignRoute)

    // ── Campaign actions (more-specific paths before /:id) ─────────────────
    // /api/v1/admin/newsletter/campaigns/:id/test-send
    .route('/', adminTestSendCampaignRoute)
    // /api/v1/admin/newsletter/campaigns/:id/send
    .route('/', adminSendCampaignRoute)
    // /api/v1/admin/newsletter/campaigns/:id/cancel
    .route('/', adminCancelCampaignRoute)
    // /api/v1/admin/newsletter/campaigns/:id/metrics
    .route('/', adminCampaignMetricsRoute)
    // /api/v1/admin/newsletter/campaigns/:id/audience-count
    .route('/', adminCampaignAudienceCountRoute)
    // /api/v1/admin/newsletter/campaigns/:id/errors
    .route('/', adminCampaignErrorsRoute)

    // ── Campaign get / update / delete ─────────────────────────────────────
    // /api/v1/admin/newsletter/campaigns/:id
    .route('/', adminGetCampaignRoute)
    .route('/', adminUpdateCampaignRoute)
    .route('/', adminDeleteCampaignRoute);

// Re-export singletons test seam
export { _resetCampaignRouteSingletons } from './_singletons';
