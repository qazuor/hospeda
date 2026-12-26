/**
 * API Route Registration
 * Organizes all routes into three tiers:
 *   - Public:    /api/v1/public/*    (no auth required)
 *   - Protected: /api/v1/protected/* (auth required, own resources)
 *   - Admin:     /api/v1/admin/*     (admin role + permissions)
 */

import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';
import { ApiInfoSchema } from '@repo/schemas';
import { mountAccommodationCacheInvalidation } from '../middlewares/accommodation-cache-invalidation';
import { adminAuthOriginGuard } from '../middlewares/admin-auth-origin-guard';
import { mustChangePasswordGate } from '../middlewares/must-change-password';
import { mountPartnerCacheInvalidation } from '../middlewares/partner-cache-invalidation';
import { mountPublicCacheWriteRules } from '../middlewares/public-cache-strategy';
import { createSlidingWindowPerUserRateLimit } from '../middlewares/rate-limit';
import { socialFeatureTagMiddleware } from '../middlewares/social-feature-tag';
import type { AppOpenAPI } from '../types';
import { env, getRateLimitConfig } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { createSimpleRoute } from '../utils/route-factory';
// ─── Entity route imports (from entity barrels) ───────────────────────────────
import {
    adminAccommodationRoutes,
    protectedAccommodationRoutes,
    publicAccommodationRoutes
} from './accommodation';
import { adminExternalReputationRoutes } from './accommodation-external-reputation/admin/index.js';
import {
    experienceReputation,
    venueReputation
} from './accommodation-external-reputation/google-routes.js';
import { protectedExternalReputationRoutes } from './accommodation-external-reputation/protected/index.js';
import { publicExternalReputationRoutes } from './accommodation-external-reputation/public/index.js';
// ─── Non-entity route imports ─────────────────────────────────────────────────
import { protectedAccountAccessRoutes } from './account-access/protected';
import { publicAccountClaimRoutes } from './account-claim/public/index.js';
import { adminAddonCatalogRoutes } from './addon-catalog/admin/index.js';
import { mountAdminContentRoutes } from './admin-content-routes';
import {
    adminAiConversationsRoutes,
    adminAiCredentialsRoutes,
    adminAiPostGenerateRoute,
    adminAiPromptsRoutes,
    adminAiSettingsRoutes,
    adminAiTranslateRoute,
    adminAiUsageRoutes
} from './ai/index.js';
import { protectedAiRoutes } from './ai/protected/index.js';
import {
    aiSocialCatalogRoute,
    aiSocialDraftsRoute,
    aiSocialPublicDataRoute
} from './ai/social/index.js';
import { protectedAiConnectionRoutes } from './ai-connection';
import {
    adminAllianceRoutes,
    protectedAllianceRoutes,
    publicAllianceRoutes
} from './alliance/index.js';
import { adminAmenityRoutes, protectedAmenityRoutes, publicAmenityRoutes } from './amenity';
import { adminAppLogRoutes } from './app-logs';
import {
    adminAttractionRoutes,
    protectedAttractionRoutes,
    publicAttractionRoutes
} from './attraction';
import { adminAuditLogRoutes, adminSecurityLogRoutes } from './audit-logs';
import { adminAuthRoutes, authRoutes, protectedAuthRoutes } from './auth';
import { createBetterAuthRouter } from './auth/handler';
import { publicAuthorRoutes } from './author/public/index.js';
import { protectedAddonPurchaseRoutes } from './billing-addon/index.js';
import { adminBillingAddonProductRoutes } from './billing-addon-product/admin/index.js';
import { adminBillingAgreementRoutes } from './billing-agreement/admin/index.js';
import { adminBillingDeadlineRoutes } from './billing-deadlines/admin/index.js';
import { adminBillingPermanentGrantRoutes } from './billing-permanent-grant/admin/index.js';
import { adminPlanMigrationRoutes } from './billing-plan-migration/admin/index.js';
import { adminBillingPriceRoutes } from './billing-price/admin/index.js';
import { adminBillingPromoCodeRoutes } from './billing-promo/admin/index.js';
import { protectedBillingPromoRoutes } from './billing-promo/index.js';
import { adminBillingReconciliationRoutes } from './billing-reconciliation/admin/index.js';
import { adminBillingReferralRoutes } from './billing-referral/admin/index.js';
import { adminBillingRefundRoutes } from './billing-refund/admin/index.js';
import { adminBillingSubscriptionRoutes } from './billing-subscription/admin/inspect.js';
import {
    protectedBillingSubscriptionReadRoutes,
    protectedBillingSubscriptionRoutes
} from './billing-subscription/index.js';
import { publicGetReceiptPdfByTokenRoute } from './billing-subscription/public/receipt-by-token.js';
import { publicCalendarExportRoutes } from './calendar-export/public/index.js';
import { protectedCommentRoutes } from './comment';
import { commercialProposalAdminRoutes } from './commercial-proposals';
import { contactRoutes } from './contact';
import { adminContentModerationRoutes } from './content-moderation/admin';
import {
    adminConversationsRouter,
    protectedConversationRoutes,
    publicConversationsRouter
} from './conversations';
import { adminCronRoutes } from './cron-admin';
import {
    adminDestinationRoutes,
    protectedDestinationRoutes,
    publicDestinationRoutes
} from './destination';
import {
    directEmailAdminRoutes,
    directEmailPublicRoutes,
    directEmailSuppressionAdminRoutes,
    directEmailTemplateAdminRoutes
} from './direct-email';
import { docsIndexRoutes, scalarRoutes, swaggerRoutes } from './docs';
import { adminEmailPreviewRoutes } from './email-preview/admin/index.js';
import { protectedEventRoutes, publicEventRoutes } from './event';
import {
    adminEventLocationRoutes,
    protectedEventLocationRoutes,
    publicEventLocationRoutes
} from './event-location';
import {
    adminEventOrganizerRoutes,
    protectedEventOrganizerRoutes,
    publicEventOrganizerRoutes
} from './event-organizer';
import { adminExchangeRateRoutes } from './exchange-rates/admin/index.js';
import { publicExchangeRateRoutes } from './exchange-rates/public/index.js';
import {
    adminExperienceRoutes,
    protectedExperienceRoutes,
    publicExperienceRoutes
} from './experience';
import { adminFeatureRoutes, protectedFeatureRoutes, publicFeatureRoutes } from './feature';
import {
    adminFeatureFlagRoutes,
    protectedFeatureFlagRoutes,
    publicFeatureFlagRoutes
} from './feature-flags';
import { publicFeedbackRoutes } from './feedback';
import { adminGeocodingRoutes, protectedGeocodingRoutes } from './geocoding';
import { dbHealthRoutes, healthRoutes, liveRoutes, readyRoutes } from './health';
import { mediaHealthRoutes } from './health/media';
import { protectedHostRoutes } from './host';
import { protectedHostOnboardingRoutes } from './host-onboarding';
import { adminHostTradeRoutes, protectedHostTradeRoutes } from './host-trade';
import { adminHostTradeCategoryRoutes, publicHostTradeCategoryRoutes } from './host-trade-category';
import { adminHostTradeCategoryGroupRoutes } from './host-trade-category-group';
import {
    adminIntegrationClientRoutes,
    adminIntegrationDeliveryRoutes,
    adminIntegrationEventRoutes
} from './integration-client/admin';
import { integrationCatalogRoute, integrationEventsRoute } from './integration-machine';
import {
    mercadoLibreAuthorizeRoute,
    mercadoLibreCallbackRoute
} from './integrations/mercadolibre-oauth/index.js';
import { interactionRoutes } from './interactions';
import { adminListingFixRequestRoutes } from './listing-fix-requests/admin/index.js';
import { publicListingPreviewRoutes } from './listing-preview/public/index.js';
import { mcpRoutes } from './mcp';
import { adminMcpActivityRoutes } from './mcp-activity';
import { adminMediaRoutes } from './media/admin';
import { protectedMediaRoutes } from './media/protected';
import { metricsRoutes } from './metrics';
import { adminModerationRoutes } from './moderation/admin';
import {
    newsletterAdminRoutes,
    newsletterProtectedRoutes,
    newsletterPublicRoutes
} from './newsletter';
import {
    adminOwnerPromotionRoutes,
    protectedOwnerPromotionRoutes,
    publicOwnerPromotionRoutes
} from './owner-promotion';
import { adminPartnerApplicationRoutes } from './partner-application';
import {
    protectedPartnerClaimRoutes,
    publicPartnerApplicationRoutes,
    publicPartnerClaimRoutes
} from './partner-application/index.js';
import { partnerLogoClickRoutes } from './partner-logo-clicks';
import { adminPartnerTypeRoutes, publicPartnerTypeRoutes } from './partner-type';
import {
    adminConfigurePartnerBillingRoute,
    adminCreatePartnerMentionsRoute,
    adminCreatePartnerRoute,
    adminDeletePartnerMentionRoute,
    adminDeletePartnerRoute,
    adminGetPartnerRoute,
    adminListPartnerMentionsRoute,
    adminListPartnersRoute,
    adminPreviewPartnerBillingSetupRoute,
    adminReviewPartnerContentRoute,
    adminUpdatePartnerMentionRoute,
    adminUpdatePartnerRoute,
    protectedPartnerRoutes,
    publicPartnersRoutes
} from './partners';
import { adminEmptyPartnerPresenceRoute } from './partners/admin/empty-presence';
import { adminModeratePartnerPresenceRoute } from './partners/admin/presence-moderation';
import { adminPlanCatalogRoutes } from './plan-catalog/admin/index.js';
import { publicPlanCatalogRoutes } from './plan-catalog/public/index.js';
import { adminPlatformSettingsRoutes } from './platform-settings/admin/index.js';
import { publicPlatformSettingsRoutes } from './platform-settings/public/index.js';
import { publicSessionRecordingRoutes } from './platform-settings/public/session-recording.js';
import { publicTrackingModeRoutes } from './platform-settings/public/tracking-mode.js';
// POI category catalog: admin list/search (HOS-144 NG-1) + public catalog (HOS-147)
import { adminPoiCategoryRoutes, publicPoiCategoryRoutes } from './poi-category';
// Points of interest: seed-originated editorial catalog; admin CRUD added HOS-143
import { adminPointOfInterestRoutes, publicPointOfInterestRoutes } from './point-of-interest';
import { protectedPostRoutes, publicPostRoutes } from './post';
// ─── Entities with admin-only or specialized tiers ──────────────────────────
import { adminPostSponsorRoutes } from './postSponsor';
import { protectedPriceAlertRoutes } from './price-alert';
import { protectedProfileRoutes } from './profile';
import { adminProviderWatchRoutes } from './provider-watch/admin/index.js';
import { adminPublicStatsRoutes } from './public-stats/admin/index.js';
import { publicStatsSnapshotRoutes } from './public-stats/public/index.js';
import { publicStatsAccessRoutes } from './public-stats-access/public/index.js';
import { protectedPublishRoutes } from './publish';
// Redirectable QR codes (HOS-981): public resolution + admin CRUD
import { adminQrCodeRoutes, adminQrCodeTagRoutes, publicQrCodeRoutes } from './qr-code';
import { protectedRecommendationsRoutes } from './recommendations';
import { protectedReferralRoutes, publicReferralRoutes } from './referral';
import { revalidationRouter } from './revalidation';
import { robotsRoute } from './robots';
import { protectedSearchHistoryRoutes } from './search-history';
import { adminSessionRecordingRoutes } from './session-recording/admin/index.js';
// Retired-slug redirects (HOS-3080): old detail URLs answer 301 to the current slug
import { publicSlugRedirectRoutes } from './slug-redirect/index.js';
import {
    adminGetGptActionSchemaRoute,
    adminGetMakeWebhookSchemaRoute,
    adminSocialAudienceRoutes,
    adminSocialAuditLogRoutes,
    adminSocialBatchRoutes,
    adminSocialCampaignRoutes,
    adminSocialCredentialRoutes,
    adminSocialDashboardRoutes,
    adminSocialFooterRoutes,
    adminSocialHashtagRoutes,
    adminSocialHashtagSetRoutes,
    adminSocialPlatformFormatRoutes,
    adminSocialPostTransitionRoutes,
    adminSocialPublishLogRoutes,
    adminSocialSettingRoutes
} from './social/index';
import { adminSponsorshipRoutes, protectedSponsorshipRoutes } from './sponsorship';
import { adminSponsorshipLevelRoutes } from './sponsorship-level';
import { adminSponsorshipPackageRoutes } from './sponsorship-package';
import { publicStatsRoutes } from './stats/public';
import { adminSystemRoutes } from './system/admin';
import { publicPostTagRoutes } from './tag/post-tag/index.js';
import {
    adminEntityTagRoutes,
    adminInternalTagRoutes,
    adminOwnTagRoutes,
    adminSystemTagRoutes,
    adminUserTagModerationRoutes
} from './tag/user-tag/index.js';
import { publicTestimonialRoutes } from './testimonials/public';
import { adminTrialRoutes } from './trial/admin/extend.js';
import { adminUserRoutes, protectedUserRoutes, publicUserRoutes } from './user';
import { protectedUserBookmarkRoutes, publicUserBookmarkRoutes } from './user-bookmark';
import { protectedUserBookmarkCollectionRoutes } from './user-bookmark-collection';
import { adminVenueRoutes, protectedVenueRoutes, publicVenueRoutes } from './venue';
import {
    protectedGuestListEntryRoutes,
    protectedMyGuestListEntryRoutes,
    protectedVenueGuestListOwnerRoutes,
    publicVenueGuestListRoutes
} from './venue-guest-list';
import {
    protectedMyVenueNotificationRoutes,
    protectedVenueNotificationRoutes,
    publicVenueNotificationRoutes
} from './venue-notification';
import {
    protectedMyVenueGroupMembershipRoutes,
    protectedMyVenueReservationRoutes,
    protectedVenueGroupInviteRoutes,
    protectedVenueReservationRoutes,
    publicVenueGroupInviteRoutes
} from './venue-reservation';
import { adminVerticalDeadlineRoutes } from './vertical-deadlines/admin/index.js';
import { adminViewsRoutes, protectedViewsRoutes, viewsRoutes } from './views';
import {
    brevoWebhookRoutes,
    mercadoPagoWebhookRoutes,
    webhookHealthRoutes,
    whatsAppWebhookRoutes
} from './webhooks';
import { adminWebhookRouter } from './webhooks/admin';
import { wellKnownRoutes } from './well-known';
import { protectedWhatsNewRoutes } from './whats-new';
import {
    adminWhatsAppAssistantRoutes,
    protectedWhatsAppAssistantRoutes
} from './whatsapp-assistant';

const rootRoute = createSimpleRoute({
    method: 'get',
    path: '/',
    summary: 'API Information',
    description: 'Returns basic information about the Hospeda API',
    tags: ['System'],
    responseSchema: ApiInfoSchema,
    handler: async () => ({
        name: 'hospeda-api',
        version: '0.0.1',
        description: 'Complete API for the Hospeda tourism accommodation platform',
        status: 'operational',
        timestamp: new Date().toISOString(),
        documentation: '/docs'
    }),
    options: {
        skipAuth: true
    }
});

export const setupRoutes = (app: AppOpenAPI) => {
    app.route('/', rootRoute);

    // robots.txt — Disallow-all for the API domain (HOS-109 T-011).
    app.route('/', robotsRoute);

    // OAuth discovery for the MCP server (HOS-2184 T-006). Root-level; 404 unless
    // HOSPEDA_MCP_ENABLED is true.
    app.route('/', wellKnownRoutes);

    // MCP Streamable HTTP endpoint (HOS-2184 T-010). Root-level, bearer-token
    // auth; 404 unless HOSPEDA_MCP_ENABLED is true.
    app.route('/', mcpRoutes);

    // ─── System routes ────────────────────────────────────────────────────────
    app.route('/health', healthRoutes);
    app.route('/health', dbHealthRoutes);
    app.route('/health', readyRoutes);
    app.route('/health', liveRoutes);
    // Media provider auth check — public, unauthenticated, returns 503 when
    // Cloudinary credentials are missing or invalid (SPEC-078-GAPS GAP-078-232).
    app.route('/api/v1/public/health', mediaHealthRoutes);

    // Per-user rate limit on ALL admin routes (HOS-325).
    //
    // `/api/v1/admin/*` was the only broad authenticated path tier with NO
    // per-user governor: a single IP-keyed bucket (200 req / 10 min) was the whole
    // control. One operator working normally in the admin panel exhausted it and
    // the API answered 429, and two operators behind one office egress IP shared
    // that one budget. (It was not the API's tightest tier in absolute terms —
    // billing POSTs and `/public/auth/*` are tighter — but it was the only one
    // governing broad authenticated traffic with nothing keyed to the user.)
    //
    // Raising the IP number alone would have removed the only control there was.
    // This mirrors what HOS-186 did for `/api/v1/protected/*`: a per-USER limiter
    // is the real governor, and the IP-keyed `admin` tier stays as an anti-abuse
    // guard only. An IP-keyed limit on authenticated traffic is hostile to CGNAT
    // at any value.
    //
    // 300 req / 60 s sits above what an admin screen costs on load (tables +
    // facets + counts + permission probes, heavier than the 200/60 s that governs
    // web browsing) while still throttling a runaway client. The IP tier was
    // re-cut to 3000/60 s so it stays strictly above this budget times the number
    // of operators plausibly sharing one egress IP — see the calibration note in
    // env-config-helpers.ts for why that arithmetic is load-bearing.
    //
    // Gated on the same `API_RATE_LIMIT_ADMIN_ENABLED` switch as the IP tier, so
    // `API_RATE_LIMIT_*_ENABLED=''` still disables admin rate limiting completely
    // — the e2e harness relies on that and runs a production build, so a limiter
    // that ignored the flag would silently throttle parallel e2e workers, which
    // all share the loopback IP.
    //
    // Mounted HERE, before the first `/api/v1/admin/*` route is registered,
    // because Hono runs middleware in registration order: mounted lower it would
    // silently skip every admin route declared above it. The actor is already on
    // the context (authMiddleware + actorMiddleware run globally before route
    // setup).
    if (getRateLimitConfig().adminEnabled) {
        app.use(
            '/api/v1/admin/*',
            createSlidingWindowPerUserRateLimit({
                windowMs: 60_000,
                max: 300,
                keyPrefix: 'admin:user'
            })
        );
    }

    app.route('/api/v1/admin/metrics', metricsRoutes);

    // ─── Auth routes ──────────────────────────────────────────────────────────
    // HOS-2766: each app has its own Better Auth instance, cookie and secret.
    app.route(WEB_AUTH_BASE_PATH, createBetterAuthRouter({ surface: 'web' }));
    // HOS-2766 I-2: only the admin app's Origin (or none) may reach the admin
    // Better Auth router; the admin cookie is also sent from the web origin.
    app.use(`${ADMIN_AUTH_BASE_PATH}/*`, adminAuthOriginGuard());
    app.route(ADMIN_AUTH_BASE_PATH, createBetterAuthRouter({ surface: 'admin' }));
    app.route('/api/v1/public/auth', authRoutes);

    try {
        // ═══════════════════════════════════════════════════════════════════════
        // PUBLIC ROUTES - No authentication required
        // ═══════════════════════════════════════════════════════════════════════

        apiLogger.debug('🔗 Registering public routes...');

        // Users (public read-only: getById, batch)
        app.route('/api/v1/public/users', publicUserRoutes);

        // Public authors list (HOS-375 T-012) — feeds the dynamic sitemap.
        // Deliberately mounted at /api/v1/public/authors, NOT under
        // /api/v1/public/users: `users` is a PRIVATE_CACHE_ENDPOINTS prefix, and
        // this payload is actor-blind, so it needs its own PUBLIC_CACHE_ENDPOINTS
        // entry to be shared-cacheable at the edge.
        app.route('/api/v1/public/authors', publicAuthorRoutes);

        // Core entities
        app.route('/api/v1/public/accommodations', publicAccommodationRoutes);

        // External reputation public block (SPEC-237 T-009)
        // Mounted at /api/v1/public/accommodations so routes resolve as:
        //   GET /api/v1/public/accommodations/:id/external-reputation
        app.route('/api/v1/public/accommodations', publicExternalReputationRoutes);
        app.route('/api/v1/public/venues', venueReputation.public);
        app.route('/api/v1/public/experiences', experienceReputation.public);
        // Venue listings (SPEC-239 T-042)
        app.route('/api/v1/public/venues', publicVenueRoutes);
        // Venue event guest list public status (HOS-2274)
        app.route('/api/v1/public/venues', publicVenueGuestListRoutes);
        // Group reservation invite page read (HOS-2277)
        app.route('/api/v1/public/venue-group-invites', publicVenueGroupInviteRoutes);
        // Experience listings (SPEC-240 T-019)
        app.route('/api/v1/public/experiences', publicExperienceRoutes);
        // Partners program public listing (SPEC-271)
        app.route('/api/v1/public/partners', publicPartnersRoutes);
        // Alliance lead intake — public "aliados" acquisition forms (HOS-277)
        app.route('/api/v1/public/alliance', publicAllianceRoutes);
        app.route('/api/v1/public/partner-applications', publicPartnerApplicationRoutes);
        app.route('/api/v1/public/partner-claims', publicPartnerClaimRoutes);
        app.route('/api/v1/public/destinations', publicDestinationRoutes);
        app.route('/api/v1/public/events', publicEventRoutes);

        // PostTag public listing (SPEC-086 — public SEO taxonomy for blog posts).
        // MUST be mounted BEFORE `/api/v1/public/posts` because Hono matches mount
        // prefixes in registration order: registering `/posts` first would route
        // any `/posts/tags` request into the posts router (where it falls into the
        // `/:id` handler with id="tags" and fails UUID validation with 400).
        app.route('/api/v1/public/posts/tags', publicPostTagRoutes);
        app.route('/api/v1/public/posts', publicPostRoutes);

        // Supporting entities
        app.route('/api/v1/public/amenities', publicAmenityRoutes);
        app.route('/api/v1/public/features', publicFeatureRoutes);
        app.route('/api/v1/public/attractions', publicAttractionRoutes);
        // Points of interest: seed-only catalog, public read tier only (HOS-113 NG-5)
        app.route('/api/v1/public/points-of-interest', publicPointOfInterestRoutes);
        // POI category catalog: public read tier for the thematic filter UI (HOS-147)
        app.route('/api/v1/public/poi-categories', publicPoiCategoryRoutes);
        // Provider trade catalog: public read tier for the selectors (HOS-919)
        app.route('/api/v1/public/host-trade-categories', publicHostTradeCategoryRoutes);
        app.route('/api/v1/public/partner-types', publicPartnerTypeRoutes);
        app.route('/api/v1/public/event-locations', publicEventLocationRoutes);
        app.route('/api/v1/public/event-organizers', publicEventOrganizerRoutes);

        // Redirectable QR codes (HOS-981): resolves a printed slug to its
        // current target and records the scan in the same call. Deliberately
        // uncached — the response both counts a scan and carries an
        // operator-editable target.
        app.route('/api/v1/public/qr', publicQrCodeRoutes);

        // Referral links (HOS-3056): `/r/:code` sets the `hospeda_ref`
        // attribution cookie (lifetime from `referral_program`) and 302s to the
        // signup page. Deliberately uncached — the response carries Set-Cookie.
        app.route('/api/v1/public/referrals', publicReferralRoutes);

        // Retired-slug resolver (HOS-3080): the web detail pages ask it after a
        // not-found and answer 301 to the entity's current slug. Not in the
        // in-process cache — see the route's own header.
        app.route('/api/v1/public/slug-redirects', publicSlugRedirectRoutes);

        // Exchange rates (public read-only — consumed by the web frontend
        // for USD/ARS price conversion).
        app.route('/api/v1/public/exchange-rates', publicExchangeRateRoutes);

        // Other public routes (read-only)
        app.route('/api/v1/public', contactRoutes);
        // SPEC-101 public newsletter — token-gated verify + unsubscribe redirects.
        app.route('/api/v1/public/newsletter', newsletterPublicRoutes);
        // One-click unsubscribe of the venue notices, token-gated (HOS-2267 6.5)
        app.route('/api/v1/public/venue-notifications', publicVenueNotificationRoutes);
        // Direct emails (HOS-2685): token-gated opt-out. GET never writes, POST suppresses.
        app.route('/api/v1/public/direct-emails', directEmailPublicRoutes);
        app.route('/api/v1/public/feedback', publicFeedbackRoutes);

        // Global platform announcements (SPEC-156 T-010): cross-device cache
        // for the web layout banner. Reads from platform_settings.announcements.global.
        app.route('/api/v1/public/announcements', publicPlatformSettingsRoutes);
        // Web session recording switch (HOS-2347): `{ enabled }` only, 30 s cache.
        app.route('/api/v1/public/session-recording', publicSessionRecordingRoutes);
        // Web analytics tracking mode (HOS-3216): `{ mode }` only, 30 s cache.
        app.route('/api/v1/public/tracking-mode', publicTrackingModeRoutes);
        // Public sales stats snapshot (HOS-3217): read from the DB only, 30 s cache.
        app.route('/api/v1/public/stats-snapshot', publicStatsSnapshotRoutes);
        app.route('/api/v1/public/stats-access', publicStatsAccessRoutes);

        // Conversations (guest-owner messaging — SPEC-085)
        // Public:    /api/v1/public/conversations/*
        // Protected: /api/v1/protected/conversations/*
        // Admin:     /api/v1/admin/conversations/*   (T-011)
        app.route('/api/v1/public/conversations', publicConversationsRouter);
        app.route('/api/v1/protected/conversations', protectedConversationRoutes);

        // Feature flags (public key-value map — no auth)
        app.route('/api/v1/public/flags', publicFeatureFlagRoutes);

        // Feature flags for current user (protected — with user/role context)
        app.route('/api/v1/protected/feature-flags', protectedFeatureFlagRoutes);

        // Platform statistics
        app.route('/api/v1/public/stats', publicStatsRoutes);

        // Testimonials
        app.route('/api/v1/public/testimonials', publicTestimonialRoutes);

        // User bookmarks (public count by entity — no auth required)
        app.route('/api/v1/public/user-bookmarks', publicUserBookmarkRoutes);

        // Owner promotions (SPEC-285 — tourist-facing read-only display)
        // Unregistered until SPEC-285 wired the public path. Requires no auth.
        app.route('/api/v1/public/owner-promotions', publicOwnerPromotionRoutes);
        app.route('/api/v1/public/plan-catalog', publicPlanCatalogRoutes);

        // Cross-entity view tracking capture (SPEC-159 T-008)
        // Fire-and-forget; always 202. No auth required.
        app.route('/api/v1/public', viewsRoutes);

        // Partner logo click capture (HOS-1063 A-3)
        // The sibling of the view beacon: fire-and-forget, always 202, no auth.
        // A separate endpoint and a separate table because a click written into
        // `entity_views` would be indistinguishable from a page view of the same
        // partner and would inflate the views card (OQ-2).
        app.route('/api/v1/public', partnerLogoClickRoutes);

        // Listing interaction capture (HOS-2256): taps on phone, map, web,
        // ticket and WhatsApp of a venue page. Fire-and-forget, always 202, no auth.
        app.route('/api/v1/public', interactionRoutes);

        apiLogger.debug('✅ Public routes registered successfully');

        // ═══════════════════════════════════════════════════════════════════════
        // PROTECTED ROUTES - Authentication required, own resources
        // ═══════════════════════════════════════════════════════════════════════

        // SPEC-239 T-041: Force-password-change gate on ALL protected routes.
        // Venue and experience owner accounts are provisioned with mustChangePassword=true.
        // Any protected request from such a user returns 403 PASSWORD_CHANGE_REQUIRED
        // until they change their password via /api/v1/protected/auth/change-password.
        // The exempt path list is maintained inside the middleware itself.
        app.use('/api/v1/protected/*', mustChangePasswordGate());

        // Per-user rate limit on ALL protected routes (rate-limit hardening,
        // defence-in-depth). Keyed by actor.id — the global rateLimitMiddleware only
        // keys by IP, which collapses NAT/CGNAT users and SSR traffic into a single
        // bucket and made a lone user trip the limiter. This gives every authenticated
        // user their own budget; the IP-keyed `general` tier stays in place purely as
        // an anti-abuse guard (NOT lowered, so shared-IP users are not penalized).
        // 200 req / 60s sits well above normal authenticated browsing yet still
        // throttles a runaway client. The actor is already on the context here
        // (authMiddleware + actorMiddleware run globally before route setup).
        app.use(
            '/api/v1/protected/*',
            createSlidingWindowPerUserRateLimit({
                windowMs: 60_000,
                max: 200,
                keyPrefix: 'prot:user'
            })
        );

        apiLogger.debug('🔗 Registering protected routes...');

        // Catalog write rules (HOS-2002): see PUBLIC_CACHE_STRATEGIES. Registered ahead of
        // every router they cover (first protected route, so also every later protected and admin router).
        mountPublicCacheWriteRules({ app });
        app.route('/api/v1/protected/auth', protectedAuthRoutes);
        app.route('/api/v1/protected/users', protectedUserRoutes);

        // Profile completion flow (SPEC-113)
        app.route('/api/v1/protected/profile', protectedProfileRoutes);
        app.route('/api/v1/protected/user-bookmarks', protectedUserBookmarkRoutes);
        app.route(
            '/api/v1/protected/user-bookmark-collections',
            protectedUserBookmarkCollectionRoutes
        );
        // Entering customers' accounts: requests, grants, stays and history (HOS-354).
        app.route('/api/v1/protected/account-access', protectedAccountAccessRoutes);
        // Connected AI assistants: list and revoke (HOS-2184 T-026). Not behind the
        // MCP flag: a user can still disconnect while the feature is off.
        app.route('/api/v1/protected/ai-connections', protectedAiConnectionRoutes);
        // WhatsApp assistant linking (HOS-2185 T-030). Each route answers 404 while
        // HOSPEDA_WHATSAPP_ASSISTANT_ENABLED is off, after the session check.
        app.route('/api/v1/protected/whatsapp-assistant', protectedWhatsAppAssistantRoutes);
        // Search history (SPEC-289 — entitlement-gated, plan-limited)
        app.route('/api/v1/protected/search-history', protectedSearchHistoryRoutes);
        // Price alerts (SPEC-286 — entitlement-gated, plan-limited)
        app.route('/api/v1/protected/price-alerts', protectedPriceAlertRoutes);
        // Personalized recommendations feed (SPEC-284 — entitlement-gated, binary in v1)
        app.route('/api/v1/protected/recommendations', protectedRecommendationsRoutes);
        // Referrals (HOS-3058): the referrer's link, referrals and reward summary.
        app.route('/api/v1/protected/referrals', protectedReferralRoutes);
        // Evict the public accommodation cache after any successful accommodation write
        // in BOTH tiers (HOS-2063). Registered ahead of every accommodation router.
        mountAccommodationCacheInvalidation({ app });
        app.route('/api/v1/protected/accommodations', protectedAccommodationRoutes);

        // External reputation owner CRUD + refresh (SPEC-237 T-008)
        // Mounted at /api/v1/protected/accommodations so that routes resolve as:
        //   GET/POST /api/v1/protected/accommodations/:id/external-listings
        //   PATCH    /api/v1/protected/accommodations/:id/external-listings/:listingId
        //   DELETE   /api/v1/protected/accommodations/:id/external-listings/:listingId
        //   PATCH    /api/v1/protected/accommodations/:id/external-reputation/master-toggle
        //   POST     /api/v1/protected/accommodations/:id/external-reputation/refresh
        app.route('/api/v1/protected/accommodations', protectedExternalReputationRoutes);
        app.route('/api/v1/protected/venues', venueReputation.owner);
        app.route('/api/v1/protected/experiences', experienceReputation.owner);
        // Venue listings (SPEC-239 T-043 / T-044)
        app.route('/api/v1/protected/venues', protectedVenueRoutes);
        // Venue event guest list: owner routes and the tourist's own entries (HOS-2274)
        app.route('/api/v1/protected/venues', protectedVenueGuestListOwnerRoutes);
        app.route('/api/v1/protected/guest-list-entries', protectedGuestListEntryRoutes);
        app.route('/api/v1/protected/me/guest-list-entries', protectedMyGuestListEntryRoutes);
        // Follow a venue and "Avisame" on an event, the tourist's side (HOS-2266)
        app.route('/api/v1/protected/venues', protectedVenueNotificationRoutes);
        app.route('/api/v1/protected/me/venue-notifications', protectedMyVenueNotificationRoutes);
        // Table / VIP reservations, the guest's side (HOS-2275 T-5)
        app.route('/api/v1/protected/venue-reservations', protectedVenueReservationRoutes);
        app.route('/api/v1/protected/me/venue-reservations', protectedMyVenueReservationRoutes);
        // Named group reservations: the invite join and the member's own groups (HOS-2277)
        app.route('/api/v1/protected/venue-group-invites', protectedVenueGroupInviteRoutes);
        app.route(
            '/api/v1/protected/me/venue-group-memberships',
            protectedMyVenueGroupMembershipRoutes
        );
        // Experience listings (SPEC-240 T-020)
        app.route('/api/v1/protected/experiences', protectedExperienceRoutes);
        // Alliance applicant self-service: my own applications (HOS-278 AC-5)
        app.route('/api/v1/protected/alliance', protectedAllianceRoutes);
        app.route('/api/v1/protected/host', protectedHostRoutes);
        app.route('/api/v1/protected/host-trades', protectedHostTradeRoutes);
        // Evict the public partner cache after any successful partner or partner-type
        // write (HOS-2368). Covers the admin and protected tiers, so it is registered
        // here, ahead of the first partner router.
        mountPartnerCacheInvalidation({ app });
        // Partner self-service: the caller's OWN listing (HOS-278 D3).
        app.route('/api/v1/protected/partners', protectedPartnerRoutes);
        app.route('/api/v1/protected/partner-claims', protectedPartnerClaimRoutes);
        app.route('/api/v1/protected/host-onboarding', protectedHostOnboardingRoutes);
        // HOS-1156: the vertical-parameterised publish precheck, which
        // generalises /host-onboarding/precheck to venue and experiences.
        app.route('/api/v1/protected/publish', protectedPublishRoutes);
        app.route('/api/v1/protected/destinations', protectedDestinationRoutes);
        app.route('/api/v1/protected/events', protectedEventRoutes);
        app.route('/api/v1/protected/posts', protectedPostRoutes);
        app.route('/api/v1/protected/comments', protectedCommentRoutes);
        app.route('/api/v1/protected/amenities', protectedAmenityRoutes);
        app.route('/api/v1/protected/features', protectedFeatureRoutes);
        app.route('/api/v1/protected/attractions', protectedAttractionRoutes);
        app.route('/api/v1/protected/event-locations', protectedEventLocationRoutes);
        app.route('/api/v1/protected/event-organizers', protectedEventOrganizerRoutes);
        app.route('/api/v1/protected/owner-promotions', protectedOwnerPromotionRoutes);
        app.route('/api/v1/protected/sponsorships', protectedSponsorshipRoutes);

        // Media (avatar uploads for authenticated users)
        app.route('/api/v1/protected/media', protectedMediaRoutes);

        // What's New (SPEC-175 — role-filtered release-notes with seen state)
        app.route('/api/v1/protected/whats-new', protectedWhatsNewRoutes);

        // Cross-entity view stats (SPEC-159 T-009/T-010)
        // Protected: host accommodation stats + editor post/event stats.
        // Public capture (T-008) lives under /api/v1/public above.
        app.route('/api/v1/protected/views', protectedViewsRoutes);

        // SPEC-208 — Protected geocoding proxy for the web accommodation editor
        app.route('/api/v1/protected/geocoding', protectedGeocodingRoutes);

        // AI protected (SPEC-198 T-004 — text-improve stream;
        // SPEC-199 search-intent and SPEC-200 chat will be added as
        // sibling spec handlers land; see ai/protected/index.ts for slots).
        app.route('/api/v1/protected/ai', protectedAiRoutes);
        app.route('/api/v1/protected/billing/subscriptions', protectedBillingSubscriptionRoutes);
        app.route('/api/v1/protected/billing/addons', protectedAddonPurchaseRoutes);
        app.route('/api/v1/protected/billing/promo-codes', protectedBillingPromoRoutes);
        app.route('/api/v1/protected/billing-subscription', protectedBillingSubscriptionReadRoutes);

        // Newsletter (SPEC-101 — subscribe / status / resend / unsubscribe live
        // under /api/v1/protected/newsletter/*, the routes mount themselves at
        // /newsletter/<verb> so we don't double-prefix here).
        app.route('/api/v1/protected', newsletterProtectedRoutes);

        // Newsletter admin routes (SPEC-101 T-101-27 / T-101-28 — campaign CRUD +
        // actions + metrics). Mounted separately from admin billing/user/etc because
        // the newsletter feature is self-contained.
        // Note: more-specific action paths (/:id/send, /:id/cancel, etc.) are
        // registered BEFORE /:id in the sub-router, so Hono resolves them correctly.
        app.route('/api/v1/admin/newsletter', newsletterAdminRoutes);

        // Direct emails (HOS-2685): one-to-one admin emails, their templates and the
        // suppression list. Each route declares its own DIRECT_EMAIL_* permission.
        app.route('/api/v1/admin/direct-emails', directEmailAdminRoutes);
        app.route('/api/v1/admin/direct-email-templates', directEmailTemplateAdminRoutes);
        app.route('/api/v1/admin/direct-email-suppressions', directEmailSuppressionAdminRoutes);
        app.route('/api/v1/admin/commercial-proposals', commercialProposalAdminRoutes);

        apiLogger.debug('✅ Protected routes registered successfully');

        // ═══════════════════════════════════════════════════════════════════════
        // ADMIN ROUTES - Admin role + permissions required
        // ═══════════════════════════════════════════════════════════════════════

        apiLogger.debug('🔗 Registering admin routes...');

        // Users
        app.route('/api/v1/admin/users', adminUserRoutes);
        // ACC:24 on an application made without an account (HOS-1494); V8b adds the applications panel here
        app.route('/api/v1/admin/partner-applications', adminPartnerApplicationRoutes);

        // Core entities
        app.route('/api/v1/admin/accommodations', adminAccommodationRoutes);

        // External reputation admin disable (SPEC-237 T-009)
        // Mounted at /api/v1/admin/accommodations so routes resolve as:
        //   POST /api/v1/admin/accommodations/:id/external-reputation/disable
        app.route('/api/v1/admin/accommodations', adminExternalReputationRoutes);
        app.route('/api/v1/admin/venues', venueReputation.admin);
        app.route('/api/v1/admin/experiences', experienceReputation.admin);
        // Venue listings (SPEC-239 T-045 / T-046)
        app.route('/api/v1/admin/venues', adminVenueRoutes);
        // Experience listings (SPEC-240 T-021)
        app.route('/api/v1/admin/experiences', adminExperienceRoutes);
        // Partners program admin management (SPEC-271)
        app.route('/api/v1/admin/partners', adminListPartnersRoute);
        app.route('/api/v1/admin/partners', adminGetPartnerRoute);
        app.route('/api/v1/admin/partners', adminCreatePartnerRoute);
        app.route('/api/v1/admin/partners', adminUpdatePartnerRoute);
        app.route('/api/v1/admin/partners', adminDeletePartnerRoute);
        app.route('/api/v1/admin/partners', adminReviewPartnerContentRoute);
        app.route('/api/v1/admin/partners', adminModeratePartnerPresenceRoute);
        app.route('/api/v1/admin/partners', adminEmptyPartnerPresenceRoute);
        app.route('/api/v1/admin/partners', adminPreviewPartnerBillingSetupRoute);
        app.route('/api/v1/admin/partners', adminConfigurePartnerBillingRoute);
        // Partner mentions log (HOS-377) — sub-resource of a partner, so it mounts
        // on the same prefix and takes the partner from its own path segment.
        app.route('/api/v1/admin/partners', adminListPartnerMentionsRoute);
        app.route('/api/v1/admin/partners', adminCreatePartnerMentionsRoute);
        app.route('/api/v1/admin/partners', adminUpdatePartnerMentionRoute);
        app.route('/api/v1/admin/partners', adminDeletePartnerMentionRoute);
        // Alliance leads admin inbox (HOS-277)
        app.route('/api/v1/admin/alliance', adminAllianceRoutes);
        app.route('/api/v1/admin/destinations', adminDestinationRoutes);
        // Admin events, posts (+ tags) and comments: one registration shared with the
        // cache-strategy router test, so moving a mount breaks that test (HOS-2002).
        mountAdminContentRoutes({ app });

        // SPEC-097 — Geocoding proxy for the admin location picker
        app.route('/api/v1/admin/geocoding', adminGeocodingRoutes);

        // Supporting entities
        app.route('/api/v1/admin/amenities', adminAmenityRoutes);
        app.route('/api/v1/admin/features', adminFeatureRoutes);
        app.route('/api/v1/admin/attractions', adminAttractionRoutes);
        app.route('/api/v1/admin/points-of-interest', adminPointOfInterestRoutes);
        app.route('/api/v1/admin/poi-categories', adminPoiCategoryRoutes);

        // Host-trade directory (SPEC-241) — admin-curated; host read perk
        app.route('/api/v1/admin/host-trades', adminHostTradeRoutes);
        // Provider trade catalog: one set of permissions gates groups and categories (HOS-919)
        app.route('/api/v1/admin/host-trade-category-groups', adminHostTradeCategoryGroupRoutes);
        app.route('/api/v1/admin/host-trade-categories', adminHostTradeCategoryRoutes);
        app.route('/api/v1/admin/partner-types', adminPartnerTypeRoutes);

        // User-tag admin routes (SPEC-086 T-025..T-028)
        // IMPORTANT mounting order: more-specific prefixes MUST be registered BEFORE
        // the generic /admin/tags router. If /admin/tags is mounted first, Hono
        // would match GET /admin/tags/internal as GET /admin/tags/:id with id='internal'.
        app.route('/api/v1/admin/tags/internal', adminInternalTagRoutes);
        app.route('/api/v1/admin/tags/system', adminSystemTagRoutes);
        app.route('/api/v1/admin/tags/own', adminOwnTagRoutes);
        app.route('/api/v1/admin/tags/user', adminUserTagModerationRoutes);

        // Entity tag assignment + attribution (SPEC-086 T-026, T-028)
        // Mounted at /admin/entities. More-specific paths in the sub-router itself
        // handle ordering: GET /:type/:id/tags/own vs GET /:type/:id/tags.
        app.route('/api/v1/admin/entities', adminEntityTagRoutes);
        app.route('/api/v1/admin/event-locations', adminEventLocationRoutes);
        app.route('/api/v1/admin/event-organizers', adminEventOrganizerRoutes);
        app.route('/api/v1/admin/post-sponsors', adminPostSponsorRoutes);
        app.route('/api/v1/admin/owner-promotions', adminOwnerPromotionRoutes);

        // Sponsorship admin routes
        app.route('/api/v1/admin/sponsorships', adminSponsorshipRoutes);
        app.route('/api/v1/admin/sponsorship-levels', adminSponsorshipLevelRoutes);
        app.route('/api/v1/admin/sponsorship-packages', adminSponsorshipPackageRoutes);

        // Admin cron job management
        app.route('/api/v1/admin/cron', adminCronRoutes);

        // MercadoLibre OAuth integration admin routes (HOS-45 / SPEC-278 T-011, T-012)
        app.route('/api/v1/admin/mercadolibre-oauth', mercadoLibreAuthorizeRoute);
        app.route('/api/v1/admin/mercadolibre-oauth', mercadoLibreCallbackRoute);

        // Admin app log viewer (SPEC-184)
        app.route('/api/v1/admin/logs', adminAppLogRoutes);

        // Admin audit & security log viewers (SPEC-162)
        app.route('/api/v1/admin/audit-logs', adminAuditLogRoutes);
        app.route('/api/v1/admin/security-logs', adminSecurityLogRoutes);

        // Admin log of every assistant (MCP) tool call (HOS-2349, MCP_ACTIVITY_VIEW)
        app.route('/api/v1/admin/mcp-activity', adminMcpActivityRoutes);

        // Admin view stats (SPEC-197 T-008–T-011)
        app.route('/api/v1/admin/views', adminViewsRoutes);

        // Conversations admin (SPEC-085 T-011)
        app.route('/api/v1/admin/conversations', adminConversationsRouter);

        // Exchange rates admin (admin-only management routes)
        app.route('/api/v1/admin/exchange-rates', adminExchangeRateRoutes);

        // Admin webhooks and auth monitoring
        app.route('/api/v1/admin/webhooks', adminWebhookRouter);
        app.route('/api/v1/admin/auth', adminAuthRoutes);

        // Moderation aggregation — pending count across content entities (SPEC-155 T-010)
        app.route('/api/v1/admin/moderation', adminModerationRoutes);
        app.route('/api/v1/admin/content-moderation', adminContentModerationRoutes);

        // System operations — health rollup for the admin dashboard (SPEC-155 card E)
        app.route('/api/v1/admin/system', adminSystemRoutes);

        // ISR revalidation management (admin only)
        app.route('/api/v1/admin/revalidation', revalidationRouter);

        // Platform settings admin (SPEC-156 PR-1: SEO defaults, maintenance mode, announcements)
        app.route('/api/v1/admin/platform-settings', adminPlatformSettingsRoutes);
        // HOS-3217: raw snapshot and config preview of the public sales stats page.
        app.route('/api/v1/admin/public-stats', adminPublicStatsRoutes);
        // HOS-1512: provider watch battery (account confirmation, authorization, shape acceptance)
        app.route('/api/v1/admin/provider-watch', adminProviderWatchRoutes);
        // HOS-2347: manual purge of expired Umami recordings
        app.route('/api/v1/admin/session-recording', adminSessionRecordingRoutes);
        // HOS-2519: admin email previewer (catalog list + single-scenario render, read-only)
        app.route('/api/v1/admin/email-previews', adminEmailPreviewRoutes);
        app.route('/api/v1/admin/billing-deadlines', adminBillingDeadlineRoutes);
        app.route('/api/v1/admin/vertical-deadlines', adminVerticalDeadlineRoutes);
        app.route('/api/v1/admin/billing-subscription', adminBillingSubscriptionRoutes);
        app.route('/api/v1/admin/billing-refunds', adminBillingRefundRoutes);
        app.route('/api/v1/admin/billing-reconciliation', adminBillingReconciliationRoutes);
        app.route('/api/v1/admin/billing-permanent-grants', adminBillingPermanentGrantRoutes);
        app.route('/api/v1/admin/billing-promo-codes', adminBillingPromoCodeRoutes);
        // HOS-3059: referral program admin (BILLING_MANAGE_REFERRALS)
        app.route('/api/v1/admin/billing/referrals', adminBillingReferralRoutes);
        app.route('/api/v1/admin/billing-prices', adminBillingPriceRoutes);
        app.route('/api/v1/admin/billing/agreements', adminBillingAgreementRoutes);
        app.route('/api/v1/admin/plan-migrations', adminPlanMigrationRoutes);
        app.route('/api/v1/admin/billing-addon-products', adminBillingAddonProductRoutes);
        app.route('/api/v1/admin/addon-catalog', adminAddonCatalogRoutes);
        app.route('/api/v1/admin/trials', adminTrialRoutes);
        app.route('/api/v1/admin/plan-catalog', adminPlanCatalogRoutes);
        app.route('/api/v1/admin/listing-fix-requests', adminListingFixRequestRoutes);

        // AI admin (SPEC-173: credential vault, settings, prompt versions, usage reporting — AI_SETTINGS_MANAGE)
        app.route('/api/v1/admin/ai/credentials', adminAiCredentialsRoutes);
        // HOS-2075: staff read of listing chat conversations (AI_CONVERSATION_VIEW_ANY, SUPER_ADMIN-only)
        app.route('/api/v1/admin/ai/conversations', adminAiConversationsRoutes);
        app.route('/api/v1/admin/ai/settings', adminAiSettingsRoutes);
        app.route('/api/v1/admin/ai/prompts', adminAiPromptsRoutes);
        app.route('/api/v1/admin/ai/usage', adminAiUsageRoutes);
        app.route('/api/v1/admin/ai/translate', adminAiTranslateRoute);
        app.route('/api/v1/admin/ai/post-generate', adminAiPostGenerateRoute);
        // HOS-2185 T-050: staff pilot cost report (AI_SETTINGS_MANAGE)
        app.route('/api/v1/admin/whatsapp-assistant', adminWhatsAppAssistantRoutes);

        // SPEC-254 T-052: tag every social-automation route for Sentry grouping.
        // Registered at the mount-point prefixes (before the routes below) so the
        // `feature: 'social-automation'` tag is set in ONE place, not on each of
        // the 60+ social route files.
        app.use('/api/v1/ai/social/*', socialFeatureTagMiddleware());
        app.use('/api/v1/admin/social/*', socialFeatureTagMiddleware());

        // AI social catalog (SPEC-254 T-026): machine-authenticated (x-hospeda-ai-key), no session.
        // Returns the full GPT-safe catalog the Custom GPT fetches before drafting a post.
        app.route('/api/v1/ai/social/catalog', aiSocialCatalogRoute);

        // AI social draft submission (SPEC-254 T-029): API-key + operator_pin gated.
        // Custom GPT submits a structured social post draft for admin review.
        app.route('/api/v1/ai/social/drafts', aiSocialDraftsRoute);

        // AI social public-data pull (HOS-66 T-023): API-key gated, read-only.
        // Custom GPT pulls public accommodations/destinations to enrich a draft.
        app.route('/api/v1/ai/social/public-data', aiSocialPublicDataRoute);

        // HOS-2780: machine tier of outbound integrations. Authenticated by the client
        // key (`x-hospeda-integration-key`) and a per-route scope, never a session;
        // rate-limited per client. Contract v1 bodies (no `{ success, data }` envelope).
        app.route('/api/v1/integrations/events', integrationEventsRoute);
        app.route('/api/v1/integrations/catalog', integrationCatalogRoute);
        // HOS-2780: admin management of integration clients (INTEGRATION_CLIENT_*).
        app.route('/api/v1/admin/integrations/clients', adminIntegrationClientRoutes);
        app.route('/api/v1/admin/integrations/deliveries', adminIntegrationDeliveryRoutes);
        app.route('/api/v1/admin/integrations/events', adminIntegrationEventRoutes);

        // Feature flags admin (FEATURE_FLAG_MANAGE permission — SUPER_ADMIN only)
        app.route('/api/v1/admin/feature-flags', adminFeatureFlagRoutes);

        // Redirectable QR codes admin (HOS-981): CRUD plus the rendered
        // download, gated on the QR_CODE_* permission family. The tag catalog
        // (HOS-2679) reuses those same QR_CODE_* verbs; it has no family of its own.
        app.route('/api/v1/admin/qr-codes', adminQrCodeRoutes);
        app.route('/api/v1/admin/qr-code-tags', adminQrCodeTagRoutes);

        // Media (entity image uploads + asset deletion)
        app.route('/api/v1/admin/media', adminMediaRoutes);

        // Social catalog admin routes (SPEC-254 T-018)
        // Catalog entity management: hashtags, hashtag-sets, footers, campaigns, batches, audiences.
        app.route('/api/v1/admin/social/hashtags', adminSocialHashtagRoutes);
        app.route('/api/v1/admin/social/hashtag-sets', adminSocialHashtagSetRoutes);
        app.route('/api/v1/admin/social/footers', adminSocialFooterRoutes);
        app.route('/api/v1/admin/social/campaigns', adminSocialCampaignRoutes);
        app.route('/api/v1/admin/social/batches', adminSocialBatchRoutes);
        app.route('/api/v1/admin/social/audiences', adminSocialAudienceRoutes);

        // Social config admin routes (SPEC-254 T-019)
        // Platform-format config (seed-only, list + patch) and settings (list + patch-by-key).
        app.route('/api/v1/admin/social/platform-formats', adminSocialPlatformFormatRoutes);
        app.route('/api/v1/admin/social/settings', adminSocialSettingRoutes);

        // Social credential vault (HOS-64 G-4, T-026)
        app.route('/api/v1/admin/social/credentials', adminSocialCredentialRoutes);

        // Social post routes (SPEC-254 T-036 transitions + T-037 CRUD)
        // Transition paths: /{id}/approve, /{id}/reject, etc.
        // CRUD paths: / (list), /{id} (detail, PATCH).
        app.route('/api/v1/admin/social/posts', adminSocialPostTransitionRoutes);

        // Social dashboard (SPEC-254 T-037)
        app.route('/api/v1/admin/social/dashboard', adminSocialDashboardRoutes);

        // Social publish logs (SPEC-254 T-037)
        app.route('/api/v1/admin/social/publish-logs', adminSocialPublishLogRoutes);

        // Social audit log (SPEC-254 T-037)
        app.route('/api/v1/admin/social/audit-log', adminSocialAuditLogRoutes);

        // GPT Action schema export (SPEC-254 T-030)
        // Returns the OpenAPI 3.1 document the operator pastes into the Custom GPT Actions config.
        app.route('/api/v1/admin/social/gpt-action-schema', adminGetGptActionSchemaRoute);

        // Make.com webhook config export (HOS-67 G-6)
        // Returns the dispatch payload/response JSON Schemas + webhook URL + API key.
        app.route('/api/v1/admin/social/make-webhook-schema', adminGetMakeWebhookSchemaRoute);

        apiLogger.debug('✅ Admin routes registered successfully');

        // ═══════════════════════════════════════════════════════════════════════
        // WEBHOOKS
        // ═══════════════════════════════════════════════════════════════════════

        app.route('/api/v1/webhooks/mercadopago', mercadoPagoWebhookRoutes);
        // HOS-2185: WhatsApp Cloud API webhook (handshake always on; signature-gated POST).
        app.route('/api/v1/webhooks/whatsapp', whatsAppWebhookRoutes);
        app.route('/api/v1/webhooks', webhookHealthRoutes);

        // HOS-2765: the emailed «Ver recibo» link opens one receipt PDF with its token
        // (X-Receipt-Token header), without a session.
        app.route('/api/v1/public/billing-subscription', publicGetReceiptPdfByTokenRoute);

        // HOS-2588: secret iCal feed of an accommodation's manual blocks (token in the path,
        // redacted from every log sink; every miss answers one non-cacheable 404).
        app.route('/api/v1/public/calendar-exports', publicCalendarExportRoutes);

        // HOS-354: an unpublished listing read with its secret preview token (in the body).
        app.route('/api/v1/public/listing-preview', publicListingPreviewRoutes);
        app.route('/api/v1/public/account-claim', publicAccountClaimRoutes);

        // SPEC-101 T-101-32: Brevo email-event webhook. Public + token-gated
        // (the URL path token is matched against HOSPEDA_BREVO_WEBHOOK_SECRET and
        // redacted from every log sink, HOS-2754).
        app.route('/api/v1/public/webhooks', brevoWebhookRoutes);
    } catch (error) {
        apiLogger.debug('❌ Failed to register routes:', String(error));
        throw error;
    }

    // Documentation routes (disabled in production for security)
    if (env.NODE_ENV === 'production') {
        apiLogger.info('Documentation routes disabled in production');
    } else {
        app.route('/docs', docsIndexRoutes);
        app.route('/docs', swaggerRoutes);
        app.route('/docs', scalarRoutes);
    }
};
