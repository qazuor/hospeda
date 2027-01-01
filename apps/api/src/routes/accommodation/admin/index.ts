/**
 * Admin accommodation routes
 * Routes that require admin-level access
 */
import { createRouter } from '../../../utils/create-app';
import { adminAccommodationLocationRoutes } from '../../listing-location/index';
import { adminAccommodationReviewRoutes } from '../reviews/admin/index.js';
import { adminAddFaqRoute } from './addFaq';
import { adminAddFeaturedMediaRoute } from './addFeaturedMedia';
import { adminAddMediaRoute } from './addMedia';
import { adminArchiveMediaRoute } from './archiveMedia';
import { adminBatchAccommodationsRoute } from './batch';
import { adminAccommodationConversionRoutes } from './conversions';
import { adminCreateAccommodationRoute } from './create';
import { adminAccommodationFamilyAvailabilityRoute } from './familyAvailability';
import { adminGetAccommodationByIdRoute } from './getById';
import { adminGetFaqsRoute } from './getFaqs';
import { adminGetMediaRoute } from './getMedia';
import { adminGetOccupancyRoute } from './getOccupancy';
import { adminListAccommodationsRoute } from './list';
import { adminModerateAccommodationRoute } from './moderate';
import { adminGetAccommodationModerationStateRoute } from './moderation-state';
import { adminAccommodationOptionsRoute } from './options';
import { adminPatchAccommodationRoute } from './patch';
import { adminPurgeOnRequestAccommodationRoute } from './purge';
import { adminRemoveFaqRoute } from './removeFaq';
import { adminRemoveMediaRoute } from './removeMedia';
import { adminReorderAccommodationFaqsRoute } from './reorderFaqs';
import { adminReorderMediaRoute } from './reorderMedia';
import { adminRestoreMediaRoute } from './restoreMedia';
import { adminSetFeaturedMediaRoute } from './setFeaturedMedia';
import { adminAccommodationUnitRoutes } from './units/index';
import { adminUpdateAccommodationRoute } from './update';
import { adminUpdateFaqRoute } from './updateFaq';
import { adminUpdateMediaRoute } from './updateMedia';
import { adminVerifyAccommodationRoute } from './verify';
import {
    adminListPendingAccommodationVideosRoute,
    adminModerateAccommodationVideoRoute
} from './videoModeration';

const app = createRouter();

// GET / - List all accommodations (including deleted)
app.route('/', adminListAccommodationsRoute);

// POST / - Create accommodation
app.route('/', adminCreateAccommodationRoute);

// POST /batch - Batch operations
// Registered before /{id} routes to prevent "batch" matching as a UUID param
app.route('/', adminBatchAccommodationsRoute);

// GET /videos/review + PATCH /:id/videos/:assetId/moderation - hosted video review (HOS-2033)
// The queue is registered before /{id} routes so "videos" is not captured as a UUID param.
app.route('/', adminListPendingAccommodationVideosRoute);
app.route('/', adminModerateAccommodationVideoRoute);

// Review admin routes (list, getById, update, delete, restore, hardDelete)
// Registered before /{id} routes to prevent "reviews" matching as a UUID param
app.route('/reviews', adminAccommodationReviewRoutes);

// GET /options - Lightweight relation-selector lookup (SPEC-169 §5.5)
// Registered before /{id} so Hono does not resolve "options" as a UUID param
app.route('/', adminAccommodationOptionsRoute);

// GET /family-availability - whether an owner can have a complex or hotel (HOS-4048)
// Registered before /{id} so "family-availability" is not resolved as a UUID param
app.route('/', adminAccommodationFamilyAvailabilityRoute);

// GET /location-duplicates - one-address report (HOS-1810)
// Registered before /{id} so "location-duplicates" is not resolved as a UUID param
app.route('/', adminAccommodationLocationRoutes.listDuplicates);

// GET /location-exception-requests, POST /location-exception-requests/:requestId/approve|reject
// - owner exception requests (HOS-2192). Literal first segment: before /{id}.
app.route('/', adminAccommodationLocationRoutes.listRequests);
app.route('/', adminAccommodationLocationRoutes.approveRequest);
app.route('/', adminAccommodationLocationRoutes.rejectRequest);

// GET|POST /conversions, GET /conversions/:conversionId, and its plan, preview, send, cancel and
// apply - conversion into a complex or hotel (HOS-4054). Literal first segment: before /{id}.
app.route('/', adminAccommodationConversionRoutes);

// GET /:id - Get by ID
app.route('/', adminGetAccommodationByIdRoute);

// GET|POST|DELETE /:id/location-exception - one-address exception (HOS-1810, HOS-2192)
app.route('/', adminAccommodationLocationRoutes.getState);
app.route('/', adminAccommodationLocationRoutes.setException);
app.route('/', adminAccommodationLocationRoutes.clearException);

// PUT /:id - Update accommodation
app.route('/', adminUpdateAccommodationRoute);

// PATCH /:id - Patch accommodation
app.route('/', adminPatchAccommodationRoute);

// POST /:id/verify - Verify / unverify accommodation
app.route('/', adminVerifyAccommodationRoute);

// POST /:id/moderate - ACC:12 two-level publication moderation; the legacy moderation column was retired by V6.9b.
app.route('/', adminModerateAccommodationRoute);

// GET /:id/moderation - current publication and fix-request state
app.route('/', adminGetAccommodationModerationStateRoute);

// POST /:id/purge - ACC:23 purge at the owner's request (PB12, mandatory reason).
app.route('/', adminPurgeOnRequestAccommodationRoute);

// GET /:id/occupancy - Occupancy calendar (staff, ACCOMMODATION_OCCUPANCY_VIEW) - HOS-43
app.route('/', adminGetOccupancyRoute);

// /:id/units, /:id/unit-groups, /:id/unit-noun, /:id/common-areas - units of a complex or hotel (HOS-4051)
app.route('/', adminAccommodationUnitRoutes);

// PATCH /:id/faqs/reorder - Reorder FAQs for an accommodation
// Registered before /:id/faqs routes to prevent "reorder" matching as a faqId param
app.route('/', adminReorderAccommodationFaqsRoute);

// GET /:id/faqs - Get accommodation FAQs
app.route('/', adminGetFaqsRoute);

// POST /:id/faqs - Add FAQ to accommodation
app.route('/', adminAddFaqRoute);

// PUT /:id/faqs/:faqId - Update FAQ in accommodation
app.route('/', adminUpdateFaqRoute);

// DELETE /:id/faqs/:faqId - Remove FAQ from accommodation
app.route('/', adminRemoveFaqRoute);

// PATCH /:id/media/reorder - Reorder gallery photos
// Registered BEFORE /:id/media/:mediaId so Hono does not resolve "reorder" as a UUID param
// (same ordering rule as /:id/faqs/reorder above).
app.route('/', adminReorderMediaRoute);

// GET /:id/media - List gallery photos
app.route('/', adminGetMediaRoute);

// POST /:id/media - Add a photo to accommodation gallery
// NOTE: Fixed-suffix routes like /:id/media/reorder MUST be registered BEFORE
// /:id/media/:mediaId to prevent Hono matching "reorder" as a UUID param.
// This comment block is the ordering anchor for future media endpoints.
// POST /:id/media/featured - Upload straight to cover (HOS-803).
// Registered before POST /:id/media so "featured" resolves as the fixed
// suffix rather than being absorbed by the collection route.
app.route('/', adminAddFeaturedMediaRoute);

app.route('/', adminAddMediaRoute);

// PUT /:id/media/:mediaId/featured - Promote a photo as the featured image
// POST /:id/media/:mediaId/archive  - Archive a visible photo
// POST /:id/media/:mediaId/restore  - Restore an archived photo
// IMPORTANT: These fixed-suffix paths (/.../featured, /.../archive, /.../restore)
// MUST be registered BEFORE /:id/media/:mediaId (DELETE) so Hono does not
// resolve "featured", "archive", or "restore" as a nested param segment.
app.route('/', adminSetFeaturedMediaRoute);
app.route('/', adminArchiveMediaRoute);
app.route('/', adminRestoreMediaRoute);

// PATCH  /:id/media/:mediaId - Correct a photo's text metadata (HOS-388)
// DELETE /:id/media/:mediaId - Remove a photo from accommodation gallery
// Both share the same path shape and differ only by method, so they sit after
// the fixed-suffix routes above for the same reason those come first.
app.route('/', adminUpdateMediaRoute);
app.route('/', adminRemoveMediaRoute);

export { app as adminAccommodationRoutes };
