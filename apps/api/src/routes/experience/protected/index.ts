/**
 * Protected experience routes (T-020 / HOS-372)
 * Routes that require authentication.
 *
 * Routes with overlapping param patterns are registered from most specific to
 * most general, matching the convention the rest of the codebase follows:
 * - /{id}/faqs/reorder (PUT) before /{id}/faqs/{faqId} (PUT/DELETE).
 * - /{experienceId}/reviews (POST) before /{id} (GET/PATCH).
 * - /{id}/media/reorder (PATCH) before /{id}/media/{mediaId} (DELETE).
 * - /{id}/media/{mediaId}/featured (PUT) before /{id}/media/{mediaId} (DELETE).
 *
 * For the two media entries this ordering is DEFENSIVE, not load-bearing: Hono
 * resolves a static segment ahead of a param at the same position regardless of
 * insertion order. Verified by mutation on the post/event twin of these routes
 * (registering the DELETE first leaves
 * `test/routes/event-post-protected-media.test.ts` green). There is no equivalent
 * venue/experience-side route test to re-run that mutation against here, but it is the
 * same Hono router. The other two entries are very likely the same, but were
 * not verified — do not read them as proven.
 */
import { createRouter } from '../../../utils/create-app';
import { ownerExperiencePreviewLinkRoutes } from '../../listing-preview/protected/index';
import { ownerExperienceTranslationRoutes } from '../../listing-translations/index';
import { protectedAddExperienceFaqRoute } from './addFaq';
import { protectedAddExperienceFeaturedMediaRoute } from './addFeaturedMedia';
import { protectedAddExperienceMediaRoute } from './addMedia';
import { protectedGetExperienceBrochureRoute } from './brochure';
import {
    protectedGetExperienceCertificatePdfRoute,
    protectedIssueExperienceCertificateRoute,
    protectedListExperienceCertificatesRoute
} from './certificates';
import { compareExperiencesRoute } from './compare';
import { protectedCreateExperienceListingRoute } from './create';
import { protectedCreateExperiencePromotionRoute } from './createPromotion';
import { protectedCreateExperienceReviewRoute } from './createReview';
import { protectedDeleteExperiencePromotionRoute } from './deletePromotion';
import {
    protectedCreateDepartureRoute,
    protectedDeleteDepartureRoute,
    protectedListDeparturesRoute,
    protectedPatchDepartureRoute,
    protectedRepeatDepartureRoute
} from './departures';
import { protectedExperienceEngagementStatsRoute } from './engagementStats';
import { protectedGetExperienceByIdRoute } from './getById';
import { protectedGetExperienceMediaRoute } from './getMedia';
import { protectedGetExperiencePhotoAllowanceRoute } from './getPhotoAllowance';
import { protectedGetExperienceVideoRoute } from './getVideoUpload';
import { protectedGetExperienceWhatsappRoute } from './getWhatsapp';
import { protectedListMyExperienceRoute } from './listMine';
import { protectedListExperiencePromotionsRoute } from './listPromotions';
import { protectedExperienceMineStatsRoute } from './mineStats';
import { protectedPatchExperienceRoute } from './patch';
import { protectedPatchExperiencePromotionRoute } from './patchPromotion';
import { protectedPublishExperienceRoute } from './publish';
import { protectedPurgeExperienceRoute } from './purge';
import { protectedExperiencePurgePreviewRoute } from './purgePreview';
import { protectedPutExperiencePromotionRoute } from './putPromotion';
import { protectedGetExperienceQrCodeRoute } from './qrCode';
import { protectedGetExperienceQrSheetRoute } from './qrSheet';
import { protectedReactivateExperienceRoute } from './reactivate';
import { protectedRemoveExperienceFaqRoute } from './removeFaq';
import { protectedRemoveExperienceMediaRoute } from './removeMedia';
import { protectedReorderExperienceFaqsRoute } from './reorderFaqs';
import { protectedReorderExperienceMediaRoute } from './reorderMedia';
import { protectedExperienceReportFixedRoute } from './reportFixed';
import {
    protectedAcceptExperienceReservationRoute,
    protectedCancelExperienceReservationRoute,
    protectedListExperienceReservationsRoute,
    protectedRejectExperienceReservationRoute
} from './reservations';
import {
    protectedCreateExperienceReviewReplyRoute,
    protectedDeleteExperienceReviewReplyRoute,
    protectedEditExperienceReviewReplyRoute,
    protectedListReceivedExperienceReviewsRoute
} from './reviewReply';
import { protectedGetExperienceSectionStatesRoute } from './sectionStates';
import { protectedSetFeaturedExperienceMediaRoute } from './setFeaturedMedia';
import { protectedExperienceSupportEditsRoute } from './supportEdits';
import { protectedUnpublishExperienceRoute } from './unpublish';
import { protectedUpdateExperienceFaqRoute } from './updateFaq';
import { protectedUpdateExperienceMediaRoute } from './updateMedia';
import {
    protectedDeleteExperienceVideoRoute,
    protectedUploadExperienceVideoRoute
} from './videoUploads';
import { protectedExperienceViewStatsRoute } from './viewStats';
import { protectedExperienceViewStatsDailySeriesRoute } from './viewStatsDailySeries';

const app = createRouter();
app.route('/', protectedListDeparturesRoute);
app.route('/', protectedCreateDepartureRoute);
app.route('/', protectedPatchDepartureRoute);
app.route('/', protectedDeleteDepartureRoute);
app.route('/', protectedRepeatDepartureRoute);
app.route('/', protectedListExperienceReservationsRoute);
app.route('/', protectedAcceptExperienceReservationRoute);
app.route('/', protectedRejectExperienceReservationRoute);
app.route('/', protectedCancelExperienceReservationRoute);

// POST / — Owner self-service create (HOS-166 §7.2). Root path, so it cannot
// collide with any /{id}/... route.
app.route('/', protectedCreateExperienceListingRoute);

// PUT /{id}/faqs/reorder — Must be before /{id}/faqs/{faqId} (PUT).
app.route('/', protectedReorderExperienceFaqsRoute);

// GET /mine — Owner's own listings. MUST be before /{id} so the literal
// "mine" segment is not captured as an :id param.
app.route('/', protectedListMyExperienceRoute);

// POST /compare — Side-by-side comparison for tourists (HOS-3128). A literal segment
// registered before /{id} so "compare" is never captured as an id.
app.route('/', compareExperiencesRoute);

// GET /mine/views, /mine/views/daily-series — Basic view stats (HOS-734).
// Two literal segments under /mine, so ordering relative to /mine and /{id}
// is not load-bearing (Hono matches exact segment counts), but registered
// alongside /mine for readability.
app.route('/', protectedExperienceViewStatsRoute);
app.route('/', protectedExperienceMineStatsRoute);
app.route('/', protectedExperienceViewStatsDailySeriesRoute);
// GET /{id}/stats - contact attempts and favorites (HOS-2187). Registered after
// the literal /mine/* routes: `/mine/stats` has the same segment count.
app.route('/', protectedExperienceEngagementStatsRoute);

// GET /{id}/brochure — Printable PDF sheet (HOS-1058). Registered before
// /{id} for the same DEFENSIVE reason as the media entries: Hono resolves a
// static segment ahead of a param at the same position regardless of insertion
// order, so this ordering is belt-and-braces, not load-bearing.
app.route('/', protectedGetExperienceBrochureRoute);
app.route('/', protectedGetExperienceSectionStatesRoute);
app.route('/', protectedGetExperiencePhotoAllowanceRoute);
// Own MP4 (HOS-3066): GET status, POST upload, DELETE. Static segments, registered before
// /{id} for the same DEFENSIVE reason as the entries above.
app.route('/', protectedGetExperienceVideoRoute);
app.route('/', protectedUploadExperienceVideoRoute);
app.route('/', protectedDeleteExperienceVideoRoute);

// GET /{id}/qr-sheet — Printable QR sheet for the door (HOS-982). A third,
// distinct code for the same experience: `purpose: LISTING`, alongside the
// brochure's and the certificate's. NO entitlement gate (owner decision).
app.route('/', protectedGetExperienceQrSheetRoute);
app.route('/', protectedGetExperienceQrCodeRoute);

// GET/POST/DELETE /:id/preview-link - secret link to an unpublished listing (HOS-354)
app.route('/', ownerExperiencePreviewLinkRoutes);

// POST/GET /{id}/certificates and GET /{id}/certificates/{certificateId}/pdf —
// The certificate a provider issues to whoever did the experience (HOS-1057).
// Registered before /{id} for the same defensive reason as the brochure above.
app.route('/', protectedGetExperienceCertificatePdfRoute);
app.route('/', protectedIssueExperienceCertificateRoute);
app.route('/', protectedListExperienceCertificatesRoute);

// Promotions (HOS-2705) — the owner's promotions of the experience. Registered before
// /{id} for the same DEFENSIVE reason as the entries above.
//
// GET /{id}/promotions — list them. NOT entitlement-gated: reading what the owner
// loaded is never paid. POST creates (create_promotions + max_active_promotions);
// PUT and PATCH edit, and PATCH is also the pause; DELETE puts one away, which
// stays allowed after a plan downgrade.
app.route('/', protectedListExperiencePromotionsRoute);
app.route('/', protectedCreateExperiencePromotionRoute);
app.route('/', protectedPutExperiencePromotionRoute);
app.route('/', protectedPatchExperiencePromotionRoute);
app.route('/', protectedDeleteExperiencePromotionRoute);

// GET /{id} — Owner view (protected projection).
app.route('/', protectedPublishExperienceRoute);
app.route('/', protectedUnpublishExperienceRoute);
app.route('/', protectedReactivateExperienceRoute);
app.route('/', protectedPurgeExperienceRoute);
app.route('/', protectedExperiencePurgePreviewRoute);
app.route('/', protectedExperienceSupportEditsRoute);
app.route('/', protectedExperienceReportFixedRoute);
// GET /{id}/whatsapp - the number for any signed-in visitor (HOS-2709).
app.route('/', protectedGetExperienceWhatsappRoute);
app.route('/', protectedGetExperienceByIdRoute);

// PATCH /{id} — Owner operational update.
app.route('/', protectedPatchExperienceRoute);
// GET/PUT /{id}/translations + POST /{id}/translations/ai - owner translations (HOS-2658)
app.route('/', ownerExperienceTranslationRoutes.get);
app.route('/', ownerExperienceTranslationRoutes.putManual);
app.route('/', ownerExperienceTranslationRoutes.postAi);

// POST /{id}/faqs — Add FAQ.
app.route('/', protectedAddExperienceFaqRoute);

// PUT /{id}/faqs/{faqId} — Update FAQ.
app.route('/', protectedUpdateExperienceFaqRoute);

// DELETE /{id}/faqs/{faqId} — Remove FAQ.
app.route('/', protectedRemoveExperienceFaqRoute);

// POST /{experienceId}/reviews — Tourist creates a review.
app.route('/', protectedCreateExperienceReviewRoute);

// GET /{id}/reviews/received and POST|PATCH|DELETE /{id}/reviews/{reviewId}/reply
// — the owner's reply to a review (HOS-2707).
app.route('/', protectedListReceivedExperienceReviewsRoute);
app.route('/', protectedCreateExperienceReviewReplyRoute);
app.route('/', protectedEditExperienceReviewReplyRoute);
app.route('/', protectedDeleteExperienceReviewReplyRoute);

// Media management (HOS-372) — gated on EXPERIENCE_EDIT_OWN/EXPERIENCE_EDIT_ALL
// inside the service layer via checkExperienceCanEditMedia.

// PATCH /{id}/media/reorder — Must be before /{id}/media/{mediaId} (DELETE).
app.route('/', protectedReorderExperienceMediaRoute);

// GET /{id}/media — List gallery photos.
app.route('/', protectedGetExperienceMediaRoute);

// POST /{id}/media — Add photo to gallery.
// POST /:id/media/featured - Upload straight to cover (HOS-803).
// Registered before POST /:id/media so "featured" resolves as the fixed
// suffix rather than being absorbed by the collection route.
app.route('/', protectedAddExperienceFeaturedMediaRoute);

app.route('/', protectedAddExperienceMediaRoute);

// PUT /{id}/media/{mediaId}/featured — Must be before /{id}/media/{mediaId} (DELETE).
app.route('/', protectedSetFeaturedExperienceMediaRoute);

// DELETE /{id}/media/{mediaId} — Remove photo from gallery.
app.route('/', protectedRemoveExperienceMediaRoute);

// PATCH /:id/media/:mediaId - Correct a photo's text metadata
// (caption/description/alt/attribution) — HOS-1036.
app.route('/', protectedUpdateExperienceMediaRoute);

export { app as protectedExperienceRoutes };
