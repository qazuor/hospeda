/**
 * Admin experience routes (SPEC-240 T-021 / HOS-372).
 * Routes that require admin-level access.
 *
 * IMPORTANT: Route ordering matters — more-specific paths MUST be registered
 * BEFORE /{id} catch-alls to prevent Hono from resolving static segments
 * ("batch", "options", "reviews", "assign-owner") as UUID params:
 *   - /batch         registered before /{id}
 *   - /reviews       registered before /{id}
 *   - /options       registered before /{id}
 *   - /{id}/faqs/reorder  registered before /{id}/faqs/{faqId}
 *   - /{id}/media/reorder  registered before /{id}/media/{mediaId}
 *   - /{id}/media/{mediaId}/featured  registered before /{id}/media/{mediaId}
 */
import { createRouter } from '../../../utils/create-app';
import { adminExperienceReviewRoutes } from '../reviews/admin/index.js';
import { adminAddExperienceFaqRoute } from './addFaq';
import { adminAddExperienceFeaturedMediaRoute } from './addFeaturedMedia';
import { adminAddExperienceMediaRoute } from './addMedia';
import { adminAssignExperienceOwnerRoute } from './assignOwner';
import { adminBatchExperiencesRoute } from './batch';
import { adminCreateExperienceRoute } from './create';
import {
    adminCancelExperienceDepartureRoute,
    adminListExperienceDeparturesRoute,
    adminListExperienceReservationsRoute
} from './departures';
import { adminGetExperienceByIdRoute } from './getById';
import { adminGetExperienceFaqsRoute } from './getFaqs';
import { adminGetExperienceMediaRoute } from './getMedia';
import { adminListExperiencesRoute } from './list';
import { adminModerateExperienceRoute } from './moderate';
import { adminGetExperienceModerationStateRoute } from './moderation-state';
import { adminExperienceOptionsRoute } from './options';
import { adminPatchExperienceRoute } from './patch';
import { adminPurgeOnRequestExperienceRoute } from './purge';
import { adminRemoveExperienceFaqRoute } from './removeFaq';
import { adminRemoveExperienceMediaRoute } from './removeMedia';
import { adminReorderExperienceFaqsRoute } from './reorderFaqs';
import { adminReorderExperienceMediaRoute } from './reorderMedia';
import { adminSetFeaturedExperienceMediaRoute } from './setFeaturedMedia';
import { adminUpdateExperienceRoute } from './update';
import { adminUpdateExperienceFaqRoute } from './updateFaq';
import { adminUpdateExperienceMediaRoute } from './updateMedia';
import { adminVerifyExperienceRoute } from './verify';
import {
    adminListPendingExperienceVideosRoute,
    adminModerateExperienceVideoRoute
} from './videoModeration';

const app = createRouter();

// GET / - List all experience listings (including deleted when includeDeleted=true)
app.route('/', adminListExperiencesRoute);

// POST / - Create experience listing
app.route('/', adminCreateExperienceRoute);

// POST /batch - Batch operations
// Registered before /{id} routes to prevent "batch" matching as a UUID param
app.route('/', adminBatchExperiencesRoute);

// GET /videos/review + PATCH /:id/videos/:assetId/moderation - hosted video review (HOS-3066)
// The queue is registered before /{id} routes so "videos" is not captured as a UUID param.
app.route('/', adminListPendingExperienceVideosRoute);
app.route('/', adminModerateExperienceVideoRoute);

// Review admin routes (list, getById, update, delete, moderate)
// Registered before /{id} routes to prevent "reviews" matching as a UUID param
app.route('/reviews', adminExperienceReviewRoutes);

// GET /options - Lightweight relation-selector lookup
// Registered before /{id} so Hono does not resolve "options" as a UUID param
app.route('/', adminExperienceOptionsRoute);

// GET /:id - Get by ID
app.route('/', adminGetExperienceByIdRoute);

// PUT /:id - Full update
app.route('/', adminUpdateExperienceRoute);

// PATCH /:id - Partial update
app.route('/', adminPatchExperienceRoute);

// POST /:id/assign-owner - Set/replace listing owner
app.route('/', adminAssignExperienceOwnerRoute);

// POST /:id/verify - Verify / unverify listing (HOS-3048)
app.route('/', adminVerifyExperienceRoute);

// POST /:id/moderate - ACC:12 two-level publication moderation; the legacy moderation column was retired by V6.9b.
app.route('/', adminModerateExperienceRoute);

// GET /:id/moderation - current publication and fix-request state
app.route('/', adminGetExperienceModerationStateRoute);

// POST /:id/purge - ACC:23 purge at the owner's request (PB12, mandatory reason).
app.route('/', adminPurgeOnRequestExperienceRoute);

// PATCH /:id/faqs/reorder - Reorder FAQs for a listing
// Registered before /:id/faqs routes to prevent "reorder" matching as a faqId param
app.route('/', adminReorderExperienceFaqsRoute);

// GET /:id/faqs - Get FAQs for a listing
app.route('/', adminGetExperienceFaqsRoute);

// POST /:id/faqs - Add FAQ to a listing
app.route('/', adminAddExperienceFaqRoute);

// PUT /:id/faqs/:faqId - Update FAQ in a listing
app.route('/', adminUpdateExperienceFaqRoute);

// DELETE /:id/faqs/:faqId - Remove FAQ from a listing
app.route('/', adminRemoveExperienceFaqRoute);

// Media management (HOS-372) - gated on EXPERIENCE_EDIT_ALL

// PATCH /:id/media/reorder - Reorder gallery photos
// Registered before /:id/media/:mediaId to prevent "reorder" matching as a mediaId param
app.route('/', adminReorderExperienceMediaRoute);

// GET /:id/media - List gallery photos
app.route('/', adminGetExperienceMediaRoute);

// POST /:id/media - Add photo to gallery
// POST /:id/media/featured - Upload straight to cover (HOS-803).
// Registered before POST /:id/media so "featured" resolves as the fixed
// suffix rather than being absorbed by the collection route.
app.route('/', adminAddExperienceFeaturedMediaRoute);

app.route('/', adminAddExperienceMediaRoute);

// PUT /:id/media/:mediaId/featured - Set featured photo
// Registered before /:id/media/:mediaId to prevent "featured" suffix ambiguity
app.route('/', adminSetFeaturedExperienceMediaRoute);

// DELETE /:id/media/:mediaId - Remove photo from gallery
app.route('/', adminRemoveExperienceMediaRoute);

// PATCH /:id/media/:mediaId - Correct a photo's text metadata
// (caption/description/alt/attribution) — HOS-1036.
app.route('/', adminUpdateExperienceMediaRoute);

// Departures and their reservations (HOS-1040): read and cancel only.
app.route('/', adminListExperienceDeparturesRoute);
app.route('/', adminListExperienceReservationsRoute);
app.route('/', adminCancelExperienceDepartureRoute);

export { app as adminExperienceRoutes };
