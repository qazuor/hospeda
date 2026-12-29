/**
 * Protected accommodation routes
 * Routes that require authentication
 *
 * IMPORTANT: Routes with ownership middleware (update, patch, purge) are
 * isolated in a dedicated sub-router to prevent their app.use() middleware from
 * leaking to other routes (e.g. contact). See route-factory.ts applyRouteMiddlewares().
 */
import { createRouter } from '../../../utils/create-app';
import { ownerAccommodationLocationRoutes } from '../../listing-location/index';
import { ownerAccommodationPreviewLinkRoutes } from '../../listing-preview/protected/index';
import { ownerAccommodationTranslationRoutes } from '../../listing-translations/index';
import { protectedAccommodationReviewRoutes } from '../reviews/protected/index.js';
import { addFaqRoute } from './addFaq';
import { protectedAddFeaturedMediaRoute } from './addFeaturedMedia';
import { protectedAddMediaRoute } from './addMedia';
import { protectedAddOccupancyRoute } from './addOccupancy';
import { protectedBatchOccupancyRoute } from './batchOccupancy';
import { protectedCalendarConnectGoogleRoute } from './calendarConnectGoogle';
import { protectedCalendarConnectIcalRoute } from './calendarConnectIcal';
import { protectedCalendarDisconnectRoute } from './calendarDisconnect';
import {
    protectedCalendarExportIssueRoute,
    protectedCalendarExportRevokeRoute,
    protectedCalendarExportStatusRoute
} from './calendarExport';
import { protectedCalendarGoogleCalendarsRoute } from './calendarGoogleCalendars';
import { protectedCalendarGoogleCallbackRoute } from './calendarGoogleCallback';
import { protectedCalendarGoogleSelectCalendarRoute } from './calendarGoogleSelectCalendar';
import { protectedCalendarSyncRoute } from './calendarSync';
import { protectedCalendarSyncStatusRoute } from './calendarSyncStatus';
import { compareAccommodationsRoute } from './compare';
import { protectedGetContactRoute } from './contact';
import { protectedCreateAccommodationRoute } from './create';
import { protectedCreateAccommodationDraftRoute } from './createDraft';
import { protectedAccommodationEngagementStatsRoute } from './engagementStats';
import { protectedGetOwnAccommodationByIdRoute } from './getById';
import { getFaqsRoute } from './getFaqs';
import { protectedGetMediaRoute } from './getMedia';
import { protectedGetOccupancyRoute } from './getOccupancy';
import { protectedGetAccommodationPhotoAllowanceRoute } from './getPhotoAllowance';
import { protectedGetAccommodationVideoRoute } from './getVideoUpload';
import { protectedGetWhatsAppRoute } from './getWhatsApp';
import { hostFavoritesBreakdownRoute } from './hostFavoritesBreakdown';
import { hostMarketComparisonRoute } from './hostMarketComparison';
import { protectedImportFromUrlRoute } from './import-from-url';
import { protectedImportFromUrlAccessRoute } from './import-from-url-access';
import { protectedImportFromUrlStatusRoute } from './import-from-url-status';
import { protectedListOwnAccommodationsRoute } from './list';
import { protectedPatchAccommodationRoute } from './patch';
import { protectedPublishAccommodationRoute } from './publish';
import { protectedPurgeAccommodationRoute } from './purge';
import { protectedAccommodationPurgePreviewRoute } from './purgePreview';
import { protectedGetAccommodationQrCodeRoute } from './qrCode';
import { protectedGetAccommodationQrSheetRoute } from './qrSheet';
import { protectedReactivateAccommodationRoute } from './reactivate';
import { removeFaqRoute } from './removeFaq';
import { protectedRemoveMediaRoute } from './removeMedia';
import { protectedRemoveOccupancyRoute } from './removeOccupancy';
import { protectedReorderFaqsRoute } from './reorderFaqs';
import { protectedReorderMediaRoute } from './reorderMedia';
import { protectedAccommodationReportFixedRoute } from './reportFixed';
import { protectedGetAccommodationSectionStatesRoute } from './sectionStates';
import { protectedSetFeaturedMediaRoute } from './setFeaturedMedia';
import { protectedAccommodationSupportEditsRoute } from './supportEdits';
import { protectedAccommodationUnitRoutes } from './units/index';
import { protectedUnpublishAccommodationRoute } from './unpublish';
import { protectedUpdateAccommodationRoute } from './update';
import { updateFaqRoute } from './updateFaq';
import { protectedUpdateMediaRoute } from './updateMedia';
import { protectedUpdateOccupancyEventRoute } from './updateOccupancyEvent';
import {
    protectedDeleteAccommodationVideoRoute,
    protectedUploadAccommodationVideoRoute
} from './videoUploads';

/**
 * Sub-router for ownership-protected CRUD routes.
 * Isolates ownershipMiddleware so it does NOT leak to sibling routes.
 */
const ownershipRoutes = createRouter();
ownershipRoutes.route('/', protectedUpdateAccommodationRoute);
ownershipRoutes.route('/', protectedPatchAccommodationRoute);
// POST /:id/unpublish - Transition ACTIVE → INACTIVE
ownershipRoutes.route('/', protectedUnpublishAccommodationRoute);
ownershipRoutes.route('/', protectedReactivateAccommodationRoute);
ownershipRoutes.route('/', protectedPurgeAccommodationRoute);
ownershipRoutes.route('/', protectedAccommodationPurgePreviewRoute);
ownershipRoutes.route('/', protectedAccommodationSupportEditsRoute);
ownershipRoutes.route('/', protectedAccommodationReportFixedRoute);
// POST /:id/location-exception-request - owner asks for an address exception (HOS-2192)
ownershipRoutes.route('/', ownerAccommodationLocationRoutes.requestException);
// GET/PUT /:id/translations + POST /:id/translations/ai - owner translations (HOS-2658)
ownershipRoutes.route('/', ownerAccommodationTranslationRoutes.get);
ownershipRoutes.route('/', ownerAccommodationTranslationRoutes.putManual);
ownershipRoutes.route('/', ownerAccommodationTranslationRoutes.postAi);
// POST /:id/publish - Transition DRAFT (or INACTIVE) → ACTIVE (HOS-110)
ownershipRoutes.route('/', protectedPublishAccommodationRoute);

const app = createRouter();

// GET /my/favorites-breakdown - Per-accommodation bookmark count (SPEC-155 T-005)
// Registered before GET / to avoid the list route matching the /my/* prefix.
app.route('/', hostFavoritesBreakdownRoute);

// GET /my/market-comparison - Per-accommodation market comparison (SPEC-155 card J)
app.route('/', hostMarketComparisonRoute);

// GET / - List own accommodations (no ownership check — filtered by actor.id in handler)
app.route('/', protectedListOwnAccommodationsRoute);

// POST /compare - Side-by-side comparison (SPEC-288 T-003)
// CRITICAL: registered BEFORE GET /:id so "compare" is not captured as a UUID param.
app.route('/', compareAccommodationsRoute);

// GET /:id/stats - Contact attempts and favorites for the owner (HOS-2187). Two
// segments, so it never collides with GET /:id.
app.route('/', protectedAccommodationEngagementStatsRoute);

// GET /:id/qr-sheet - Printable QR sheet for the door (HOS-982). Two segments,
// so it never collides with GET /:id; registered ahead of it for the same
// defensive reason as the media routes below.
app.route('/', protectedGetAccommodationQrSheetRoute);
app.route('/', protectedGetAccommodationQrCodeRoute);

// GET/POST/DELETE /:id/preview-link - secret link to an unpublished listing (HOS-354)
app.route('/', ownerAccommodationPreviewLinkRoutes);

// GET /:id/sections - Section and trait availability for the owner (HOS-1809)
app.route('/', protectedGetAccommodationSectionStatesRoute);
app.route('/', protectedGetAccommodationPhotoAllowanceRoute);
// GET/POST /:id/videos/uploads, DELETE /:id/videos/uploads/:assetId - own MP4 (HOS-2033)
app.route('/', protectedGetAccommodationVideoRoute);
app.route('/', protectedUploadAccommodationVideoRoute);
app.route('/', protectedDeleteAccommodationVideoRoute);

// Units of a complex or hotel: /:id/units, /:id/unit-noun and /:id/unit-groups (HOS-55)
app.route('/', protectedAccommodationUnitRoutes);

// GET /:id - Get own accommodation by ID (ownership check in handler)
app.route('/', protectedGetOwnAccommodationByIdRoute);

// POST / - Create accommodation (no ownership check)
app.route('/', protectedCreateAccommodationRoute);

// POST /draft - Create draft accommodation with minimum required fields
app.route('/', protectedCreateAccommodationDraftRoute);

// POST /import-from-url - Import accommodation data from an external listing URL
app.route('/', protectedImportFromUrlRoute);

// GET /import-from-url/status - Poll an async Apify import run (HOS-50 T-011)
// Two path segments — never collides with GET /:id (single segment) above.
app.route('/', protectedImportFromUrlStatusRoute);
// GET /import-from-url/access - Server-resolved importer state for create flow.
app.route('/', protectedImportFromUrlAccessRoute);

// GET /:id/contact - Resolved contact info (auth required, NO ownership)
app.route('/', protectedGetContactRoute);

// GET /:id/whatsapp - WhatsApp number gated by the VIEWER's plan (HOS-19).
// Auth required, NO ownership: any authenticated tourist on the right plan may
// read it. Separate from the shared-cached public payload for cache safety.
app.route('/', protectedGetWhatsAppRoute);

// Occupancy calendar (auth required; ownership + MANAGE enforced inline in the service,
// CAN_USE_CALENDAR enforced at the route via requireEntitlement middleware on the write
// routes — mirrors the stats routes' requireEntitlement pattern) — HOS-43
// PATCH /:id/occupancy/batch registered BEFORE DELETE /:id/occupancy/:date so "batch"
// is never resolved as a :date param on a colliding method (defensive; the two are
// on different HTTP methods so Hono would not actually collide, but this keeps the
// ordering convention consistent with the reorder/featured fixed-suffix rule used
// elsewhere in this file).
app.route('/', protectedGetOccupancyRoute);
app.route('/', protectedAddOccupancyRoute);
app.route('/', protectedBatchOccupancyRoute);
// PATCH /:id/occupancy/event registered BEFORE DELETE /:id/occupancy/:date, same
// fixed-suffix-before-param-route ordering rationale as /batch above (HOS-175 Phase 3).
app.route('/', protectedUpdateOccupancyEventRoute);
app.route('/', protectedRemoveOccupancyRoute);

// Google Calendar sync (HOS-157 Phase 2) + Airbnb/Booking/generic iCal feed
// sync (HOS-162 Phase 3). Auth required; ownership + MANAGE enforced inline,
// CAN_SYNC_EXTERNAL_CALENDAR at the route on connect/sync. The callback is a
// FIXED path (no :id) matching the registered Google redirect URI —
// registered before the /:id calendar-sync routes for clarity (Hono matches
// the all-literal path unambiguously either way). `sync`/`status`/
// `disconnect` are shared across both providers (widened HOS-162 Phase 3).
app.route('/', protectedCalendarGoogleCallbackRoute);
app.route('/', protectedCalendarConnectGoogleRoute);
app.route('/', protectedCalendarConnectIcalRoute);
app.route('/', protectedCalendarSyncRoute);
// Google calendar picker (HOS-3112)
app.route('/', protectedCalendarGoogleCalendarsRoute);
app.route('/', protectedCalendarGoogleSelectCalendarRoute);
// iCal export management (HOS-2588). Registered BEFORE the disconnect route:
// DELETE /:id/calendar-sync/export must not be resolved as a `{provider}` param.
app.route('/', protectedCalendarExportStatusRoute);
app.route('/', protectedCalendarExportIssueRoute);
app.route('/', protectedCalendarExportRevokeRoute);
app.route('/', protectedCalendarSyncStatusRoute);
app.route('/', protectedCalendarDisconnectRoute);

// FAQ management (auth required, no ownership)
// PUT /:id/faqs/reorder registered BEFORE /:id/faqs/:faqId so Hono does not
// resolve "reorder" as a faqId UUID param (HOS-393, mirrors the media reorder
// ordering convention above).
app.route('/', getFaqsRoute);
app.route('/', addFaqRoute);
app.route('/', protectedReorderFaqsRoute);
app.route('/', updateFaqRoute);
app.route('/', removeFaqRoute);

// Media management (auth required, ownership via service _canUpdate)
// CRITICAL ORDERING: fixed-suffix routes (reorder, featured) BEFORE /:id/media/:mediaId
// so Hono does not resolve "reorder" or "featured" as a mediaId UUID param.
// Mirror of the ordering in apps/api/src/routes/accommodation/admin/index.ts.

// PATCH /:id/media/reorder - Reorder gallery photos
// Registered BEFORE /:id/media/:mediaId to prevent "reorder" matching as a UUID param.
app.route('/', protectedReorderMediaRoute);

// GET /:id/media - List gallery photos
app.route('/', protectedGetMediaRoute);

// POST /:id/media/featured - Upload straight to cover (HOS-803)
// Registered BEFORE POST /:id/media so "featured" is not swallowed by a route
// that would treat the rest of the path as part of the collection.
app.route('/', protectedAddFeaturedMediaRoute);

// POST /:id/media - Add a photo to accommodation gallery
app.route('/', protectedAddMediaRoute);

// PUT /:id/media/:mediaId/featured - Promote a photo as the featured image
// Registered BEFORE /:id/media/:mediaId (DELETE) so "featured" is not resolved as UUID.
app.route('/', protectedSetFeaturedMediaRoute);

// PATCH /:id/media/:mediaId - Correct photo text metadata (caption/description/alt/attribution)
// Different HTTP method than the PATCH /:id/media/reorder fixed-suffix route above, but
// registered after it anyway for readability (reorder is already ahead of it).
app.route('/', protectedUpdateMediaRoute);

// DELETE /:id/media/:mediaId - Remove a photo from accommodation gallery
app.route('/', protectedRemoveMediaRoute);

// PUT /:id, PATCH /:id, DELETE /:id - Ownership-protected CRUD
app.route('/', ownershipRoutes);

// POST /:accommodationId/reviews - Create review for an accommodation
app.route('/', protectedAccommodationReviewRoutes);

export { app as protectedAccommodationRoutes };
