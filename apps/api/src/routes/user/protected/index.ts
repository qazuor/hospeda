/**
 * Protected user routes
 * Routes that require authentication
 */
import { createRouter } from '../../../utils/create-app';
import { protectedGetMyAiUsageRoute } from './ai-usage';
import { protectedGetMyEffectiveSetRoute } from './effective-set';
import { protectedGetUserByIdRoute } from './getById';
import { newsletterToggleRoute } from './newsletter';
import { protectedPatchUserRoute } from './patch';
import { protectedGetMyPendingItemsRoute } from './pending-items';
import { userReceivedListingReviewsRoute } from './received-listing-reviews';
import { userReceivedReviewsRoute } from './received-reviews';
import { userReviewsRoute } from './reviews';
import { userStatsRoute } from './stats';
import { tourProgressGetRoute, tourProgressRoute } from './tourProgress';
import { protectedUpdateUserRoute } from './update';
import { whatsNewSeenRoute } from './whatsNewSeen';

const app = createRouter();

// GET /me/reviews - User reviews (registered before /:id to avoid path conflicts)
app.route('/', userReviewsRoute);

// GET /me/received-reviews - Reviews received on own accommodations (HOS-2199)
app.route('/', userReceivedReviewsRoute);

// GET /me/received-listing-reviews - Reviews received on own venues or experiences (HOS-3050)
app.route('/', userReceivedListingReviewsRoute);

// GET /me/stats - User statistics
app.route('/', userStatsRoute);

// POST /me/newsletter/toggle - Toggle newsletter subscription
app.route('/', newsletterToggleRoute);

// GET /me/effective-set - Read own effective capabilities (before /:id)
app.route('/', protectedGetMyEffectiveSetRoute);

// GET /me/ai-usage - Own monthly AI quota balances (HOS-2674, before /:id)
app.route('/', protectedGetMyAiUsageRoute);

// GET /me/pending - Pending items for the Menú counter (HOS-2756, before /:id)
app.route('/', protectedGetMyPendingItemsRoute);

// GET /:id - Get by ID
app.route('/', protectedGetUserByIdRoute);

// PUT /:id - Update user
app.route('/', protectedUpdateUserRoute);

// PATCH /:id - Patch user
app.route('/', protectedPatchUserRoute);

// GET /me/tour-progress - Get admin tour progress (SPEC-174)
// Registered BEFORE /:id to avoid the route being captured by the UUID param matcher.
app.route('/', tourProgressGetRoute);

// PATCH /me/whats-new-seen - Mark What's New entries as seen (SPEC-175)
// Registered BEFORE /:id to avoid the route being captured by the UUID param matcher.
app.route('/', whatsNewSeenRoute);

// PATCH /me/tour-progress - Mark an admin tour as seen (SPEC-174)
// Registered BEFORE /:id to avoid the route being captured by the UUID param matcher.
app.route('/', tourProgressRoute);

export { app as protectedUserRoutes };
