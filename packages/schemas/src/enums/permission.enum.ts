export enum PermissionCategoryEnum {
    ACCOMMODATION = 'ACCOMMODATION',
    ACCOMMODATION_LISTING = 'ACCOMMODATION_LISTING',
    ACCOMMODATION_REVIEW = 'ACCOMMODATION_REVIEW',
    AD_PRICING_CATALOG = 'AD_PRICING_CATALOG',
    ATTRACTION = 'ATTRACTION',
    CLIENT_ACCESS_RIGHT = 'CLIENT_ACCESS_RIGHT',
    CONVERSATION = 'CONVERSATION',
    CREDIT_NOTE = 'CREDIT_NOTE',
    DESTINATION = 'DESTINATION',
    DESTINATION_REVIEW = 'DESTINATION_REVIEW',
    DISCOUNT_CODE_USAGE = 'DISCOUNT_CODE_USAGE',
    EVENT = 'EVENT',
    EVENT_COMMENT = 'EVENT_COMMENT',
    EVENT_LOCATION = 'EVENT_LOCATION',
    EVENT_ORGANIZER = 'EVENT_ORGANIZER',
    EXCHANGE_RATE = 'EXCHANGE_RATE',
    INVOICE = 'INVOICE',
    INVOICE_LINE = 'INVOICE_LINE',
    METRICS = 'METRICS',
    PAYMENT = 'PAYMENT',
    PAYMENT_METHOD = 'PAYMENT_METHOD',
    PERMISSION = 'PERMISSION',
    POINT_OF_INTEREST = 'POINT_OF_INTEREST',
    /** POI category catalog (HOS-139). */
    POI_CATEGORY = 'POI_CATEGORY',
    POST = 'POST',
    POST_COMMENT = 'POST_COMMENT',
    POST_SPONSOR = 'POST_SPONSOR',
    POST_SPONSORSHIP = 'POST_SPONSORSHIP',
    PURCHASE = 'PURCHASE',
    /** Personalized recommendations feed (SPEC-284). */
    RECOMMENDATION = 'RECOMMENDATION',
    REFUND = 'REFUND',
    REVALIDATION = 'REVALIDATION',
    USER = 'USER',
    USER_BOOKMARK = 'USER_BOOKMARK',
    USER_BOOKMARK_COLLECTION = 'USER_BOOKMARK_COLLECTION',
    CLIENT = 'CLIENT',
    PRODUCT = 'PRODUCT',
    PROMOTION = 'PROMOTION',
    DISCOUNT_CODE = 'DISCOUNT_CODE',
    CAMPAIGN = 'CAMPAIGN',
    SERVICE_LISTING = 'SERVICE_LISTING',
    BENEFIT_LISTING = 'BENEFIT_LISTING',
    BENEFIT_PARTNER = 'BENEFIT_PARTNER',
    TOURIST_SERVICE = 'TOURIST_SERVICE',
    NEWSLETTER_CAMPAIGN = 'NEWSLETTER_CAMPAIGN',
    NEWSLETTER_SCHEDULE = 'NEWSLETTER_SCHEDULE',
    NEWSLETTER_SUBSCRIBER = 'NEWSLETTER_SUBSCRIBER',
    NOTIFICATION = 'NOTIFICATION',
    SERVICE_ORDER = 'SERVICE_ORDER',
    PROFESSIONAL_SERVICE = 'PROFESSIONAL_SERVICE',
    PROFESSIONAL_SERVICE_ORDER = 'PROFESSIONAL_SERVICE_ORDER',
    BILLING = 'BILLING',
    PUBLIC = 'PUBLIC',
    SPONSORSHIP = 'SPONSORSHIP',
    OWNER_PROMOTION = 'OWNER_PROMOTION',
    FEATURED_ACCOMMODATION = 'FEATURED_ACCOMMODATION',
    SYSTEM = 'SYSTEM',
    ACCESS = 'ACCESS',
    MEDIA = 'MEDIA',
    MODERATION = 'MODERATION',
    /** venue listings (HOS-1077). */
    VENUE = 'VENUE',
    /** Experience listings (HOS-1077). */
    EXPERIENCE = 'EXPERIENCE',
    HOST_TRADE = 'HOST_TRADE',
    /** Partners program (SPEC-271). */
    PARTNER = 'PARTNER',
    /** Alliance leads admin inbox — partner/sponsor/editor/service_provider (HOS-277). */
    ALLIANCE_LEAD = 'ALLIANCE_LEAD',
    /** Social media publish pipeline (SPEC-254). */
    SOCIAL_POST = 'SOCIAL_POST',
    SOCIAL_HASHTAG = 'SOCIAL_HASHTAG',
    SOCIAL_CAMPAIGN = 'SOCIAL_CAMPAIGN',
    SOCIAL_BATCH = 'SOCIAL_BATCH',
    SOCIAL_AUDIENCE = 'SOCIAL_AUDIENCE',
    SOCIAL_PLATFORM = 'SOCIAL_PLATFORM',
    SOCIAL_FOOTER = 'SOCIAL_FOOTER',
    SOCIAL_SETTINGS = 'SOCIAL_SETTINGS',
    SOCIAL_AUDIT = 'SOCIAL_AUDIT',
    /** Third-party integrations (e.g. MercadoLibre OAuth) (HOS-45 / SPEC-278). */
    INTEGRATION = 'INTEGRATION',
    /**
     * Redirectable QR codes (HOS-981).
     *
     * Declared even though `FEATURE_FLAG_MANAGE` — the value these permissions
     * are modelled on — has no category of its own. Category assignment is a
     * longest-prefix match on the enum KEY with a silent `SYSTEM` fallback, so
     * without this the four `QR_CODE_*` permissions land in the catch-all and
     * become near-impossible to find in the admin's categorized picker. That
     * picker is precisely how an operator would delegate the QR manager to
     * somebody without granting them settings wholesale, which is the reason
     * the family exists at all.
     */
    QR_CODE = 'QR_CODE',
    /** Direct one-to-one emails sent from the admin panel (HOS-2685). */
    DIRECT_EMAIL = 'DIRECT_EMAIL'
}

// PermissionEnum defines all possible built-in permissions for the Hospeda platform.
// Each permission controls access to a specific action or resource.
//
// Naming convention: <entity>.<action> (e.g., 'accommodation.create')
//
// Example usage:
// - ACCOMMODATION_CREATE: Allows creating a new accommodation.
// - EVENT_PUBLISH_TOGGLE: Allows toggling the published state of an event.
// - USER_UPDATE_PROFILE: Allows a user to update their own profile.
//
// ── Querying these values: use lower(), never a bare LIKE ───────────────────
//
// The convention above is not applied uniformly. Thirteen values spell a
// multi-word entity with dots (`event.organizer.manage`) while their own family
// spells it in camelCase (`eventOrganizer.create`, plus six siblings). Both
// spellings are live in production, and renaming any of them means migrating
// real `role_permission` rows, so the split stays.
//
// The consequence is a query trap that has already produced a wrong conclusion
// during the August 2026 smoke. Postgres `LIKE` is CASE-SENSITIVE:
//
//     where permission::text like '%organizer%'         -- returns 1 of 8
//     where lower(permission::text) like '%organizer%'  -- returns all 8
//
// The partial result reads as "this family is seeded to zero roles" — an
// ABSENCE, which is the most believable false negative there is. Normalise both
// sides of any comparison. `permission-naming-convention.guard.test.ts` freezes
// the thirteen known cases so a fourteenth cannot appear unnoticed.

export enum PermissionEnum {
    // ACCOMMODATION: Permissions related to accommodations (hotels, cabins, etc.)
    ACCOMMODATION_CREATE = 'accommodation.create', // Allows creating a new accommodation.
    ACCOMMODATION_UPDATE_OWN = 'accommodation.update.own', // Allows updating own accommodation.
    ACCOMMODATION_UPDATE_ANY = 'accommodation.update.any', // Allows updating any accommodation.
    ACCOMMODATION_DELETE_OWN = 'accommodation.delete.own', // Allows deleting own accommodation.
    ACCOMMODATION_DELETE_ANY = 'accommodation.delete.any', // Allows deleting any accommodation.
    ACCOMMODATION_RESTORE_OWN = 'accommodation.restore.own', // Allows restoring own deleted accommodation.
    ACCOMMODATION_RESTORE_ANY = 'accommodation.restore.any', // Allows restoring any deleted accommodation.
    ACCOMMODATION_HARD_DELETE = 'accommodation.hardDelete', // Allows permanently deleting an accommodation.
    ACCOMMODATION_SOFT_DELETE_VIEW = 'accommodation.softDelete.view', // Allows viewing soft-deleted accommodations.
    ACCOMMODATION_PUBLISH = 'accommodation.publish', // Allows publishing or unpublishing an accommodation.
    ACCOMMODATION_REVIEW_MODERATE = 'accommodation.review.moderate', // Allows moderating accommodation reviews.
    ACCOMMODATION_VIEW_ALL = 'accommodation.viewAll', // Allows viewing all accommodations (including private).
    ACCOMMODATION_VIEW_OWN = 'accommodation.viewOwn', // SPEC-169: Allows viewing/listing only OWN accommodations; the server forces owner scoping. Strictly weaker than ACCOMMODATION_VIEW_ALL (never exposes other owners' rows or others' PRIVATE records).
    ACCOMMODATION_VIEW_PRIVATE = 'accommodation.view.private', // Allows viewing private accommodations.
    ACCOMMODATION_VIEW_DRAFT = 'accommodation.view.draft', // Allows viewing draft accommodations.
    ACCOMMODATION_LOCATION_EXACT_VIEW = 'accommodation.location.exact.view', // Allows viewing exact coordinates and full address (privacy-sensitive). Public/anonymous users get approximated location only.
    ACCOMMODATION_TAGS_MANAGE = 'accommodation.tags.manage', // Allows managing tags for accommodations.
    ACCOMMODATION_FEATURES_EDIT = 'accommodation.features.edit', // Allows editing accommodation features.
    ACCOMMODATION_AMENITIES_EDIT = 'accommodation.amenities.edit', // Allows editing accommodation amenities.
    ACCOMMODATION_GALLERY_MANAGE = 'accommodation.gallery.manage', // Allows managing accommodation gallery.
    ACCOMMODATION_CONTACT_UPDATE = 'accommodation.contact.update', // Allows updating accommodation contact info.
    ACCOMMODATION_IA_SUGGESTIONS_VIEW = 'accommodation.iaSuggestions.view', // Allows viewing AI suggestions for accommodations.
    ACCOMMODATION_IA_CONTENT_APPROVE = 'accommodation.iaContent.approve', // Allows approving AI-generated content for accommodations.
    ACCOMMODATION_SLUG_MANAGE = 'accommodation.slug.manage', // Allows managing accommodation slugs.
    ACCOMMODATION_OCCUPANCY_MANAGE = 'accommodation.occupancy.manage', // HOS-43: Allows managing (create/toggle/delete) an accommodation's occupancy calendar.
    ACCOMMODATION_OCCUPANCY_VIEW = 'accommodation.occupancy.view', // HOS-43: Allows viewing an accommodation's occupancy calendar.

    // ACCOMMODATION: Granular section permissions
    ACCOMMODATION_BASIC_INFO_EDIT = 'accommodation.basicInfo.edit', // Allows editing basic accommodation information
    ACCOMMODATION_CONTACT_INFO_EDIT = 'accommodation.contactInfo.edit', // Allows editing accommodation contact information
    ACCOMMODATION_LOCATION_EDIT = 'accommodation.location.edit', // Allows editing accommodation location
    ACCOMMODATION_SERVICES_EDIT = 'accommodation.services.edit', // Allows editing accommodation services and amenities
    ACCOMMODATION_PRICE_EDIT = 'accommodation.price.edit', // Allows editing accommodation pricing
    ACCOMMODATION_SCHEDULE_EDIT = 'accommodation.schedule.edit', // Allows editing accommodation schedule
    ACCOMMODATION_MEDIA_EDIT = 'accommodation.media.edit', // Allows editing accommodation media
    ACCOMMODATION_FAQS_EDIT = 'accommodation.faqs.edit', // Allows editing accommodation FAQs
    ACCOMMODATION_STATES_EDIT = 'accommodation.states.edit', // Allows editing accommodation states
    ACCOMMODATION_SEO_EDIT = 'accommodation.seo.edit', // Allows editing accommodation SEO information
    ACCOMMODATION_ADMIN_INFO_EDIT = 'accommodation.adminInfo.edit', // Allows editing accommodation admin information

    // ACCOMMODATION: Specific field permissions
    ACCOMMODATION_OWNER_CHANGE = 'accommodation.owner.change', // Allows changing accommodation owner
    ACCOMMODATION_FEATURED_TOGGLE = 'accommodation.featured.toggle', // Allows toggling featured status
    ACCOMMODATION_VERIFY = 'accommodation.verify', // Verify/unverify accommodations (admin-only)
    ACCOMMODATION_VISIBILITY_CHANGE = 'accommodation.visibility.change', // Allows changing accommodation visibility
    ACCOMMODATION_LIFECYCLE_CHANGE = 'accommodation.lifecycle.change', // Allows changing accommodation lifecycle state
    ACCOMMODATION_MODERATION_CHANGE = 'accommodation.moderation.change', // Allows changing accommodation moderation state

    // ACCOMMODATION_LISTING: Permissions related to accommodation listing management
    ACCOMMODATION_LISTING_CREATE = 'accommodationListing.create', // Allows creating a new accommodation listing.
    ACCOMMODATION_LISTING_UPDATE = 'accommodationListing.update', // Allows updating an accommodation listing.
    ACCOMMODATION_LISTING_DELETE = 'accommodationListing.delete', // Allows deleting an accommodation listing (soft delete).
    ACCOMMODATION_LISTING_VIEW = 'accommodationListing.view', // Allows viewing accommodation listing information.
    ACCOMMODATION_LISTING_RESTORE = 'accommodationListing.restore', // Allows restoring a deleted accommodation listing.
    ACCOMMODATION_LISTING_HARD_DELETE = 'accommodationListing.hardDelete', // Allows permanently deleting an accommodation listing.
    ACCOMMODATION_LISTING_STATUS_MANAGE = 'accommodationListing.status.manage', // Allows managing accommodation listing status (draft, active, paused, archived).

    // Catalog management for amenities/features
    AMENITY_VIEW = 'amenity.view', // Allows viewing amenity information.
    AMENITY_CREATE = 'amenity.create', // Allows creating a new amenity in the catalog.
    AMENITY_UPDATE = 'amenity.update', // Allows updating an amenity in the catalog.
    AMENITY_DELETE = 'amenity.delete', // Allows deleting an amenity from the catalog.
    AMENITY_FEATURED_TOGGLE = 'amenity.featured.toggle', // Allows toggling featured status of an amenity.
    AMENITY_LIFECYCLE_CHANGE = 'amenity.lifecycle.change', // Allows changing amenity lifecycle state.
    FEATURE_VIEW = 'feature.view', // Allows viewing feature information.
    FEATURE_CREATE = 'feature.create', // Allows creating a new feature in the catalog.
    FEATURE_UPDATE = 'feature.update', // Allows updating a feature in the catalog.
    FEATURE_DELETE = 'feature.delete', // Allows deleting a feature from the catalog.
    FEATURE_FEATURED_TOGGLE = 'feature.featured.toggle', // Allows toggling featured status of a feature.
    FEATURE_LIFECYCLE_CHANGE = 'feature.lifecycle.change', // Allows changing feature lifecycle state.

    // DESTINATION: Permissions related to destinations (cities, regions, etc.)
    DESTINATION_CREATE = 'destination.create', // Allows creating a new destination.
    DESTINATION_UPDATE = 'destination.update', // Allows updating a destination.
    DESTINATION_DELETE = 'destination.delete', // Allows deleting a destination.
    DESTINATION_RESTORE = 'destination.restore', // Allows restoring a deleted destination.
    DESTINATION_HARD_DELETE = 'destination.hardDelete', // Allows permanently deleting a destination.
    DESTINATION_SOFT_DELETE_VIEW = 'destination.softDelete.view', // Allows viewing soft-deleted destinations.
    DESTINATION_FEATURED_TOGGLE = 'destination.featured.toggle', // Allows toggling featured status of a destination.
    DESTINATION_VISIBILITY_TOGGLE = 'destination.visibility.toggle', // Allows toggling visibility of a destination.
    DESTINATION_LIFECYCLE_CHANGE = 'destination.lifecycle.change', // Allows changing destination lifecycle state.
    DESTINATION_MODERATION_CHANGE = 'destination.moderation.change', // Allows changing destination moderation state.
    DESTINATION_REVIEW_MODERATE = 'destination.review.moderate', // Allows moderating destination reviews.
    DESTINATION_TAGS_MANAGE = 'destination.tags.manage', // Allows managing tags for destinations.
    DESTINATION_GALLERY_MANAGE = 'destination.gallery.manage', // Allows managing destination gallery.
    DESTINATION_IA_SUGGESTIONS_VIEW = 'destination.iaSuggestions.view', // Allows viewing AI suggestions for destinations.
    DESTINATION_IA_CONTENT_APPROVE = 'destination.iaContent.approve', // Allows approving AI-generated content for destinations.
    DESTINATION_SLUG_MANAGE = 'destination.slug.manage', // Allows managing destination slugs.
    DESTINATION_VIEW_PRIVATE = 'destination.view.private', // Allows viewing private destinations.
    DESTINATION_VIEW_DRAFT = 'destination.view.draft', // Allows viewing draft destinations.
    DESTINATION_VIEW_ALL = 'destination.viewAll', // Allows viewing all destinations.
    DESTINATION_ATTRACTION_MANAGE = 'destination.attraction.manage', // Allows managing destination attractions.
    DESTINATION_POINT_OF_INTEREST_MANAGE = 'destination.pointOfInterest.manage', // Allows managing destination points of interest (HOS-113).

    // EVENT: Permissions related to events (festivals, shows, etc.)
    EVENT_CREATE = 'event.create', // Allows creating a new event.
    EVENT_UPDATE = 'event.update', // Allows updating an event.
    EVENT_DELETE = 'event.delete', // Allows deleting an event.
    EVENT_RESTORE = 'event.restore', // Allows restoring a deleted event.
    EVENT_HARD_DELETE = 'event.hardDelete', // Allows permanently deleting an event.
    EVENT_SOFT_DELETE_VIEW = 'event.softDelete.view', // Allows viewing soft-deleted events.
    EVENT_PUBLISH_TOGGLE = 'event.publish.toggle', // Allows publishing or unpublishing an event.
    EVENT_FEATURED_TOGGLE = 'event.featured.toggle', // Allows toggling featured status of an event.
    EVENT_VISIBILITY_CHANGE = 'event.visibility.change', // Allows changing event visibility.
    EVENT_LIFECYCLE_CHANGE = 'event.lifecycle.change', // Allows changing event lifecycle state.
    EVENT_MODERATION_CHANGE = 'event.moderation.change', // Allows changing event moderation state.
    EVENT_LOCATION_UPDATE = 'event.location.update', // Allows updating event location.
    EVENT_ORGANIZER_MANAGE = 'event.organizer.manage', // Allows managing event organizers.
    EVENT_SLUG_MANAGE = 'event.slug.manage', // Allows managing event slugs.
    EVENT_COMMENT_CREATE = 'event.comment.create', // Allows creating comments on events.
    EVENT_COMMENT_VIEW = 'event.comment.view', // Allows viewing all comments on events (admin-level).
    EVENT_COMMENT_MODERATE = 'event.comment.moderate', // Allows approving/rejecting/deleting event comments.
    EVENT_VIEW_PRIVATE = 'event.view.private', // Allows viewing private events.
    EVENT_VIEW_DRAFT = 'event.view.draft', // Allows viewing draft events.
    EVENT_VIEW_ALL = 'event.viewAll', // Allows viewing all events.
    EVENT_LOCATION_MANAGE = 'event.location.manage', // Allows managing event locations catalog.
    // Author-scoped variants (HOS-374). The flat EVENT_UPDATE/EVENT_DELETE above
    // remain the unscoped "any" side; these grant the same verb over the actor's
    // OWN content only, matched on authorId.
    EVENT_VIEW_OWN = 'event.view.own', // Allows viewing events the actor authored.
    EVENT_UPDATE_OWN = 'event.update.own', // Allows updating events the actor authored.
    EVENT_DELETE_OWN = 'event.delete.own', // Allows deleting events the actor authored.
    EVENT_PUBLISH_OWN = 'event.publish.own', // Allows publishing and unpublishing events the actor authored.

    // POST: Permissions related to blog posts and articles
    POST_CREATE = 'post.create', // Allows creating a new post.
    POST_UPDATE = 'post.update', // Allows updating a post.
    POST_DELETE = 'post.delete', // Allows deleting a post.
    POST_RESTORE = 'post.restore', // Allows restoring a deleted post.
    POST_HARD_DELETE = 'post.hardDelete', // Allows permanently deleting a post.
    POST_SOFT_DELETE_VIEW = 'post.softDelete.view', // Allows viewing soft-deleted posts.
    POST_PUBLISH_TOGGLE = 'post.publish.toggle', // Allows publishing or unpublishing a post.
    POST_SPONSOR_MANAGE = 'post.sponsor.manage', // Allows managing post sponsors.
    POST_TAGS_MANAGE = 'post.tags.manage', // Allows managing tags for posts.
    POST_FEATURED_TOGGLE = 'post.featured.toggle', // Allows toggling featured status of a post.
    POST_VISIBILITY_CHANGE = 'post.visibility.change', // Allows changing post visibility.
    POST_LIFECYCLE_CHANGE = 'post.lifecycle.change', // Allows changing post lifecycle state.
    POST_MODERATION_CHANGE = 'post.moderation.change', // Allows changing post moderation state.
    POST_SLUG_MANAGE = 'post.slug.manage', // Allows managing post slugs.
    POST_COMMENT_CREATE = 'post.comment.create', // Allows creating comments on posts.
    POST_COMMENT_VIEW = 'post.comment.view', // Allows viewing all comments on posts (admin-level).
    POST_COMMENT_MODERATE = 'post.comment.moderate', // Allows approving/rejecting/deleting post comments.
    POST_VIEW_PRIVATE = 'post.view.private', // Allows viewing private posts.
    POST_VIEW_DRAFT = 'post.view.draft', // Allows viewing draft posts.
    POST_VIEW_ALL = 'post.viewAll', // Allows viewing all posts.
    POST_SPONSORSHIP_MANAGE = 'post.sponsorship.manage', // Allows managing post sponsorships/contracts.
    // Author-scoped variants (HOS-374). The flat POST_UPDATE/POST_DELETE above
    // remain the unscoped "any" side; these grant the same verb over the actor's
    // OWN content only, matched on authorId.
    POST_VIEW_OWN = 'post.view.own', // Allows viewing posts the actor authored.
    POST_UPDATE_OWN = 'post.update.own', // Allows updating posts the actor authored.
    POST_DELETE_OWN = 'post.delete.own', // Allows deleting posts the actor authored.
    POST_PUBLISH_OWN = 'post.publish.own', // Allows publishing and unpublishing posts the actor authored.

    // USER: Permissions related to user management and actions
    USER_READ_ALL = 'user.read.all', // Allows reading all user profiles.
    USER_CREATE = 'user.create', // Allows creating a new user.
    USER_UPDATE_ROLES = 'user.update.roles', // Allows updating user roles.
    USER_UPDATE_ANY = 'user.update.any', // Allows updating any user's profile.
    USER_VISIBILITY_CHANGE = 'user.visibility.change', // Allows changing user visibility.
    USER_LIFECYCLE_CHANGE = 'user.lifecycle.change', // Allows changing user lifecycle state.
    USER_DELETE = 'user.delete', // Allows deleting a user.
    USER_BOOKMARK_MANAGE = 'user.bookmark.manage', // Allows managing user bookmarks.
    USER_VIEW_PROFILE = 'user.view.profile', // Allows viewing own user profile.
    USER_BLOCK = 'user.block', // Allows blocking a user.
    USER_BLOCK_PRIVILEGED = 'user.block.privileged', // Allows banning or unbanning a user who can block users themselves (holds USER_BLOCK or USER_BLOCK_PRIVILEGED). On top of USER_BLOCK. SUPER_ADMIN-only (HOS-2766 D-10).
    ACCOUNT_ACT_AS = 'account.actAs', // Allows asking for access to customer accounts and entering, in the web, the ones a SUPER_ADMIN enabled for the holder (HOS-354). Never a staff account.
    ACCOUNT_ACT_AS_CREATE = 'account.actAs.create', // Allows creating a customer's account and inviting them to claim it (HOS-354).
    ACCOUNT_ACT_AS_MANAGE = 'account.actAs.manage', // Allows approving, assigning and revoking access to customer accounts, and entering any account (HOS-354). SUPER_ADMIN-only.
    USER_RESTORE = 'user.restore', // Allows restoring a deleted user.
    USER_HARD_DELETE = 'user.hardDelete', // Allows permanently deleting a user.
    USER_SOFT_DELETE_VIEW = 'user.softDelete.view', // Allows viewing soft-deleted users.
    USER_ACTIVITY_LOG_VIEW = 'user.activityLog.view', // Allows viewing user activity logs.
    USER_PASSWORD_RESET = 'user.password.reset', // Allows resetting user password.
    USER_UPDATE_PROFILE = 'user.update.profile', // Allows updating own user profile.
    USER_SETTINGS_UPDATE = 'user.settings.update', // Allows updating own user settings.
    MANAGE_USERS = 'user.manage', // Allows full management of users (create, update, delete, roles).

    // PUBLIC USER ACTIONS: Permissions for actions available to public or logged-in users
    ACCOMMODATION_REVIEW_CREATE = 'accommodation.review.create', // Allows creating a review for an accommodation.
    ACCOMMODATION_REVIEW_UPDATE = 'accommodation.review.update', // Allows updating own accommodation review.
    DESTINATION_REVIEW_CREATE = 'destination.review.create', // Allows creating a review for a destination.
    DESTINATION_REVIEW_UPDATE = 'destination.review.update', // Allows updating own destination review.
    HOST_CONTACT_VIEW = 'host.contact.view', // Allows viewing host contact information.
    HOST_MESSAGE_SEND = 'host.message.send', // Allows sending a message to a host.

    // METRICS: Permissions related to metrics management
    METRICS_RESET = 'metrics.reset', // Allows resetting metrics counters.

    // SYSTEM: System-level permissions
    AUDIT_LOG_VIEW = 'auditLog.view', // Allows viewing the admin audit log (SUPER_ADMIN only).
    SECURITY_LOG_VIEW = 'securityLog.view', // Allows viewing the security log (SUPER_ADMIN only).
    SYSTEM_MAINTENANCE_MODE = 'system.maintenanceMode', // Allows toggling system maintenance mode.
    TRANSLATIONS_MANAGE = 'translations.manage', // Allows managing translations.
    MULTILANGUAGE_CONTENT_EDIT = 'content.multilanguage.edit', // Allows editing multilingual content.
    MANAGE_CONTENT = 'content.manage', // Allows full management of content (posts, events, accommodations).
    DASHBOARD_BASE_VIEW = 'dashboard.baseView', // Allows viewing the base dashboard.
    DASHBOARD_FULL_VIEW = 'dashboard.fullView', // Allows viewing the full dashboard.
    SETTINGS_MANAGE = 'settings.manage', // Allows managing system settings.
    STATS_VIEW = 'stats.view', // Allows viewing system statistics.
    NOTIFICATION_CONFIGURE = 'notification.configure', // Allows configuring notification settings.
    SEO_MANAGE = 'seo.manage', // Allows managing SEO settings.

    // ACCESS: Permissions for accessing different panels and APIs
    ACCESS_PANEL_ADMIN = 'access.panelAdmin', // Allows accessing the admin panel.
    ACCESS_API_ADMIN = 'access.apiAdmin', // Allows accessing the admin API.
    ACCESS_API_PUBLIC = 'access.apiPublic', // Allows accessing the public API.
    ACCESS_API_PRIVATE = 'access.apiPrivate', // Allows accessing private API endpoints.
    ACCESS_PERMISSIONS_MANAGE = 'access.permissions.manage', // Allows managing permission assignments.

    // LOGGING & ERROR TRACKING: Permissions for logs, errors, analytics
    LOGS_VIEW_ALL = 'logs.viewAll', // Allows viewing all logs.
    ERRORS_VIEW = 'errors.view', // Allows viewing error logs.
    ANALYTICS_VIEW = 'analytics.view', // Allows viewing analytics data.
    ANALYTICS_SESSION_RECORDING_MANAGE = 'analytics.sessionRecording.manage', // Allows reading and switching the web session recording (Umami replays + heatmaps) on or off (HOS-2347). Granted to SUPER_ADMIN by the seed; not locked (D-3), so per-user overrides can extend it.
    ANALYTICS_TRACKING_MODE_MANAGE = 'analytics.trackingMode.manage', // Allows reading and switching the web analytics tracking mode (consent | all) (HOS-3216). Granted to SUPER_ADMIN by the seed; not locked, so per-user overrides can extend it.

    // DEBUG & DEPLOY: Permissions for debugging and bulk operations
    DEBUG_TOOLS_ACCESS = 'system.debugTools.access', // Allows accessing debug tools.
    ENTITIES_BULK_IMPORT = 'entities.bulk.import', // Allows bulk importing entities.
    ENTITIES_BULK_EXPORT = 'entities.bulk.export', // Allows bulk exporting entities.

    // UI / CUSTOMIZATION: Permissions for UI and layout configuration
    THEME_EDIT = 'ui.theme.edit', // Allows editing the UI theme.
    HOMEPAGE_LAYOUT_CONFIGURE = 'ui.homepageLayout.configure', // Allows configuring the homepage layout.

    // CLIENT: Permissions related to client management (billing, subscriptions)
    CLIENT_CREATE = 'client.create', // Allows creating a new client.
    CLIENT_UPDATE = 'client.update', // Allows updating a client.
    CLIENT_DELETE = 'client.delete', // Allows deleting a client (soft delete).
    CLIENT_VIEW = 'client.view', // Allows viewing client information.
    CLIENT_RESTORE = 'client.restore', // Allows restoring a deleted client.
    CLIENT_HARD_DELETE = 'client.hardDelete', // Allows permanently deleting a client.
    MANAGE_CLIENTS = 'client.manage', // Allows full management of clients.

    // PRODUCT: Permissions related to product management
    PRODUCT_CREATE = 'product.create', // Allows creating a new product.
    PRODUCT_UPDATE = 'product.update', // Allows updating a product.
    PRODUCT_DELETE = 'product.delete', // Allows deleting a product.
    PRODUCT_VIEW = 'product.view', // Allows viewing product information.
    MANAGE_PRODUCTS = 'product.manage', // Allows full management of products.

    // PRICING_TIER: Permissions related to pricing tier management
    PRICING_TIER_CREATE = 'pricingTier.create', // Allows creating a new pricing tier.
    PRICING_TIER_UPDATE = 'pricingTier.update', // Allows updating a pricing tier.
    PRICING_TIER_DELETE = 'pricingTier.delete', // Allows deleting a pricing tier.
    PRICING_TIER_VIEW = 'pricingTier.view', // Allows viewing pricing tier information.

    // PROMOTION: Permissions related to marketing promotions management
    PROMOTION_CREATE = 'promotion.create', // Allows creating a new promotion.
    PROMOTION_UPDATE = 'promotion.update', // Allows updating a promotion.
    PROMOTION_DELETE = 'promotion.delete', // Allows deleting a promotion.
    PROMOTION_VIEW = 'promotion.view', // Allows viewing promotion information.
    PROMOTION_RESTORE = 'promotion.restore', // Allows restoring a deleted promotion.
    PROMOTION_HARD_DELETE = 'promotion.hardDelete', // Allows permanently deleting a promotion.
    PROMOTION_SOFT_DELETE_VIEW = 'promotion.softDelete.view', // Allows viewing soft-deleted promotions.
    PROMOTION_MANAGE_RULES = 'promotion.rules.manage', // Allows managing promotion rules and conditions.
    PROMOTION_ANALYTICS_VIEW = 'promotion.analytics.view', // Allows viewing promotion performance analytics.
    PROMOTION_APPLY = 'promotion.apply', // Allows applying promotions to purchases.

    // DISCOUNT_CODE: Permissions related to discount code management
    DISCOUNT_CODE_CREATE = 'discountCode.create', // Allows creating a new discount code.
    DISCOUNT_CODE_UPDATE = 'discountCode.update', // Allows updating a discount code.
    DISCOUNT_CODE_DELETE = 'discountCode.delete', // Allows deleting a discount code (soft delete).
    DISCOUNT_CODE_VIEW = 'discountCode.view', // Allows viewing discount code information.
    DISCOUNT_CODE_RESTORE = 'discountCode.restore', // Allows restoring a deleted discount code.
    DISCOUNT_CODE_HARD_DELETE = 'discountCode.hardDelete', // Allows permanently deleting a discount code.
    DISCOUNT_CODE_SOFT_DELETE_VIEW = 'discountCode.softDelete.view', // Allows viewing soft-deleted discount codes.
    DISCOUNT_CODE_VALIDATE = 'discountCode.validate', // Allows validating if a discount code can be used.
    DISCOUNT_CODE_APPLY = 'discountCode.apply', // Allows applying discount codes to purchases.
    DISCOUNT_CODE_USAGE_VIEW = 'discountCode.usage.view', // Allows viewing discount code usage history.
    DISCOUNT_CODE_ANALYTICS_VIEW = 'discountCode.analytics.view', // Allows viewing discount code performance analytics.

    // CAMPAIGN: Permissions related to marketing campaign management
    CAMPAIGN_CREATE = 'campaign.create', // Allows creating a new campaign.
    CAMPAIGN_UPDATE = 'campaign.update', // Allows updating a campaign.
    CAMPAIGN_DELETE = 'campaign.delete', // Allows deleting a campaign (soft delete).
    CAMPAIGN_VIEW = 'campaign.view', // Allows viewing campaign information.
    CAMPAIGN_RESTORE = 'campaign.restore', // Allows restoring a deleted campaign.
    CAMPAIGN_HARD_DELETE = 'campaign.hardDelete', // Allows permanently deleting a campaign.
    CAMPAIGN_SOFT_DELETE_VIEW = 'campaign.softDelete.view', // Allows viewing soft-deleted campaigns.
    CAMPAIGN_STATUS_MANAGE = 'campaign.status.manage', // Allows managing campaign status (activate, pause, complete, cancel).
    CAMPAIGN_BUDGET_MANAGE = 'campaign.budget.manage', // Allows managing campaign budget and spending.
    CAMPAIGN_PERFORMANCE_VIEW = 'campaign.performance.view', // Allows viewing campaign performance metrics.
    CAMPAIGN_ANALYTICS_VIEW = 'campaign.analytics.view', // Allows viewing campaign analytics and ROI.

    // AD_MEDIA_ASSET: Permissions related to advertising media asset management
    AD_MEDIA_ASSET_CREATE = 'adMediaAsset.create', // Allows creating a new advertising media asset.
    AD_MEDIA_ASSET_UPDATE = 'adMediaAsset.update', // Allows updating an advertising media asset.
    AD_MEDIA_ASSET_DELETE = 'adMediaAsset.delete', // Allows deleting an advertising media asset (soft delete).
    AD_MEDIA_ASSET_VIEW = 'adMediaAsset.view', // Allows viewing advertising media asset information.
    AD_MEDIA_ASSET_RESTORE = 'adMediaAsset.restore', // Allows restoring a deleted advertising media asset.
    AD_MEDIA_ASSET_HARD_DELETE = 'adMediaAsset.hardDelete', // Allows permanently deleting an advertising media asset.
    AD_MEDIA_ASSET_SOFT_DELETE_VIEW = 'adMediaAsset.softDelete.view', // Allows viewing soft-deleted advertising media assets.
    AD_MEDIA_ASSET_STATUS_MANAGE = 'adMediaAsset.status.manage', // Allows managing advertising media asset status.
    AD_MEDIA_ASSET_PERFORMANCE_VIEW = 'adMediaAsset.performance.view', // Allows viewing advertising media asset performance metrics.

    // AD_SLOT: Permissions related to advertising slot management
    AD_SLOT_CREATE = 'adSlot.create', // Allows creating a new advertising slot.
    AD_SLOT_UPDATE = 'adSlot.update', // Allows updating an advertising slot.
    AD_SLOT_DELETE = 'adSlot.delete', // Allows deleting an advertising slot (soft delete).
    AD_SLOT_VIEW = 'adSlot.view', // Allows viewing advertising slot information.
    AD_SLOT_RESTORE = 'adSlot.restore', // Allows restoring a deleted advertising slot.
    AD_SLOT_HARD_DELETE = 'adSlot.hardDelete', // Allows permanently deleting an advertising slot.
    AD_SLOT_SOFT_DELETE_VIEW = 'adSlot.softDelete.view', // Allows viewing soft-deleted advertising slots.
    AD_SLOT_STATUS_MANAGE = 'adSlot.status.manage', // Allows managing advertising slot status (activate/deactivate).
    AD_SLOT_PRICING_MANAGE = 'adSlot.pricing.manage', // Allows managing advertising slot pricing and rates.
    AD_SLOT_AVAILABILITY_MANAGE = 'adSlot.availability.manage', // Allows managing advertising slot availability and scheduling.
    AD_SLOT_PERFORMANCE_VIEW = 'adSlot.performance.view', // Allows viewing advertising slot performance metrics.

    // AD_SLOT_RESERVATION: Permissions related to advertising slot reservation management
    AD_SLOT_RESERVATION_CREATE = 'adSlotReservation.create', // Allows creating a new advertising slot reservation.
    AD_SLOT_RESERVATION_UPDATE = 'adSlotReservation.update', // Allows updating an advertising slot reservation.
    AD_SLOT_RESERVATION_DELETE = 'adSlotReservation.delete', // Allows deleting an advertising slot reservation (soft delete).
    AD_SLOT_RESERVATION_VIEW = 'adSlotReservation.view', // Allows viewing advertising slot reservation information.
    AD_SLOT_RESERVATION_RESTORE = 'adSlotReservation.restore', // Allows restoring a deleted advertising slot reservation.
    AD_SLOT_RESERVATION_HARD_DELETE = 'adSlotReservation.hardDelete', // Allows permanently deleting an advertising slot reservation.
    AD_SLOT_RESERVATION_SOFT_DELETE_VIEW = 'adSlotReservation.softDelete.view', // Allows viewing soft-deleted advertising slot reservations.
    AD_SLOT_RESERVATION_STATUS_MANAGE = 'adSlotReservation.status.manage', // Allows managing advertising slot reservation status (activate/pause/cancel/end).

    // SPONSORSHIP: Permissions related to sponsorship management
    SPONSORSHIP_CREATE = 'sponsorship.create', // Allows creating a new sponsorship.
    SPONSORSHIP_UPDATE = 'sponsorship.update', // Allows updating a sponsorship.
    SPONSORSHIP_DELETE = 'sponsorship.delete', // Allows deleting a sponsorship (soft delete).
    SPONSORSHIP_VIEW = 'sponsorship.view', // Allows viewing sponsorship information.
    SPONSORSHIP_RESTORE = 'sponsorship.restore', // Allows restoring a deleted sponsorship.
    SPONSORSHIP_HARD_DELETE = 'sponsorship.hardDelete', // Allows permanently deleting a sponsorship.
    SPONSORSHIP_STATUS_MANAGE = 'sponsorship.status.manage', // Allows managing sponsorship status (activate, pause, expire, cancel).
    // SPONSORSHIP: Granular ownership-scoped permissions
    SPONSORSHIP_VIEW_ANY = 'sponsorship.view.any', // Allows viewing any sponsorship regardless of ownership.
    SPONSORSHIP_VIEW_OWN = 'sponsorship.view.own', // Allows viewing own sponsorships only.
    SPONSORSHIP_UPDATE_ANY = 'sponsorship.update.any', // Allows updating any sponsorship regardless of ownership.
    SPONSORSHIP_UPDATE_OWN = 'sponsorship.update.own', // Allows updating own sponsorships only.
    SPONSORSHIP_SOFT_DELETE_ANY = 'sponsorship.softDelete.any', // Allows soft-deleting any sponsorship regardless of ownership.
    SPONSORSHIP_SOFT_DELETE_OWN = 'sponsorship.softDelete.own', // Allows soft-deleting own sponsorships only.
    SPONSORSHIP_HARD_DELETE_ANY = 'sponsorship.hardDelete.any', // Allows permanently deleting any sponsorship regardless of ownership.
    SPONSORSHIP_HARD_DELETE_OWN = 'sponsorship.hardDelete.own', // Allows permanently deleting own sponsorships only.
    SPONSORSHIP_RESTORE_ANY = 'sponsorship.restore.any', // Allows restoring any soft-deleted sponsorship regardless of ownership.
    SPONSORSHIP_RESTORE_OWN = 'sponsorship.restore.own', // Allows restoring own soft-deleted sponsorships only.
    SPONSORSHIP_UPDATE_VISIBILITY_ANY = 'sponsorship.updateVisibility.any', // Allows updating visibility of any sponsorship regardless of ownership.
    SPONSORSHIP_UPDATE_VISIBILITY_OWN = 'sponsorship.updateVisibility.own', // Allows updating visibility of own sponsorships only.

    // OWNER_PROMOTION: Permissions related to owner promotion management
    OWNER_PROMOTION_CREATE = 'ownerPromotion.create', // Allows creating a new owner promotion.
    OWNER_PROMOTION_UPDATE = 'ownerPromotion.update', // Allows updating an owner promotion.
    OWNER_PROMOTION_DELETE = 'ownerPromotion.delete', // Allows deleting an owner promotion (soft delete).
    OWNER_PROMOTION_VIEW = 'ownerPromotion.view', // Allows viewing owner promotion information.
    OWNER_PROMOTION_RESTORE = 'ownerPromotion.restore', // Allows restoring a deleted owner promotion.
    OWNER_PROMOTION_HARD_DELETE = 'ownerPromotion.hardDelete', // Allows permanently deleting an owner promotion.
    OWNER_PROMOTION_STATUS_MANAGE = 'ownerPromotion.status.manage', // Allows managing owner promotion status.
    // OWNER_PROMOTION: Granular ownership-scoped permissions
    OWNER_PROMOTION_VIEW_ANY = 'ownerPromotion.view.any', // Allows viewing any owner promotion regardless of ownership.
    OWNER_PROMOTION_VIEW_OWN = 'ownerPromotion.view.own', // Allows viewing own owner promotions only.
    OWNER_PROMOTION_UPDATE_ANY = 'ownerPromotion.update.any', // Allows updating any owner promotion regardless of ownership.
    OWNER_PROMOTION_UPDATE_OWN = 'ownerPromotion.update.own', // Allows updating own owner promotions only.
    OWNER_PROMOTION_SOFT_DELETE_ANY = 'ownerPromotion.softDelete.any', // Allows soft-deleting any owner promotion regardless of ownership.
    OWNER_PROMOTION_SOFT_DELETE_OWN = 'ownerPromotion.softDelete.own', // Allows soft-deleting own owner promotions only.
    OWNER_PROMOTION_HARD_DELETE_ANY = 'ownerPromotion.hardDelete.any', // Allows permanently deleting any owner promotion regardless of ownership.
    OWNER_PROMOTION_HARD_DELETE_OWN = 'ownerPromotion.hardDelete.own', // Allows permanently deleting own owner promotions only.
    OWNER_PROMOTION_RESTORE_ANY = 'ownerPromotion.restore.any', // Allows restoring any soft-deleted owner promotion regardless of ownership.
    OWNER_PROMOTION_RESTORE_OWN = 'ownerPromotion.restore.own', // Allows restoring own soft-deleted owner promotions only.
    OWNER_PROMOTION_UPDATE_VISIBILITY_ANY = 'ownerPromotion.updateVisibility.any', // Allows updating visibility of any owner promotion regardless of ownership.
    OWNER_PROMOTION_UPDATE_VISIBILITY_OWN = 'ownerPromotion.updateVisibility.own', // Allows updating visibility of own owner promotions only.

    // FEATURED_ACCOMMODATION: Permissions related to featured accommodation management
    FEATURED_ACCOMMODATION_CREATE = 'featuredAccommodation.create', // Allows creating a new featured accommodation.
    FEATURED_ACCOMMODATION_UPDATE = 'featuredAccommodation.update', // Allows updating a featured accommodation.
    FEATURED_ACCOMMODATION_DELETE = 'featuredAccommodation.delete', // Allows deleting a featured accommodation (soft delete).
    FEATURED_ACCOMMODATION_VIEW = 'featuredAccommodation.view', // Allows viewing featured accommodation information.
    FEATURED_ACCOMMODATION_RESTORE = 'featuredAccommodation.restore', // Allows restoring a deleted featured accommodation.
    FEATURED_ACCOMMODATION_HARD_DELETE = 'featuredAccommodation.hardDelete', // Allows permanently deleting a featured accommodation.
    FEATURED_ACCOMMODATION_STATUS_MANAGE = 'featuredAccommodation.status.manage', // Allows managing featured accommodation status and priority.

    // SERVICE_LISTING: Permissions related to service listing management
    SERVICE_LISTING_CREATE = 'serviceListing.create', // Allows creating a new service listing.
    SERVICE_LISTING_UPDATE = 'serviceListing.update', // Allows updating a service listing.
    SERVICE_LISTING_DELETE = 'serviceListing.delete', // Allows deleting a service listing (soft delete).
    SERVICE_LISTING_VIEW = 'serviceListing.view', // Allows viewing service listing information.
    SERVICE_LISTING_RESTORE = 'serviceListing.restore', // Allows restoring a deleted service listing.
    SERVICE_LISTING_HARD_DELETE = 'serviceListing.hardDelete', // Allows permanently deleting a service listing.
    SERVICE_LISTING_STATUS_MANAGE = 'serviceListing.status.manage', // Allows managing service listing status (draft, pending, active, paused, rejected, expired).

    // ACCOMMODATION_REVIEW: Permissions related to accommodation review management (additional)
    ACCOMMODATION_REVIEW_DELETE = 'accommodationReview.delete', // Allows deleting an accommodation review (soft delete).
    ACCOMMODATION_REVIEW_VIEW = 'accommodationReview.view', // Allows viewing accommodation review information.
    ACCOMMODATION_REVIEW_RESTORE = 'accommodationReview.restore', // Allows restoring a deleted accommodation review.
    ACCOMMODATION_REVIEW_HARD_DELETE = 'accommodationReview.hardDelete', // Allows permanently deleting an accommodation review.
    ACCOMMODATION_REVIEW_REPORT = 'accommodationReview.report', // Allows reporting inappropriate reviews.

    // AD_PRICING_CATALOG: Permissions related to ad pricing catalog management
    AD_PRICING_CATALOG_CREATE = 'adPricingCatalog.create', // Allows creating a new ad pricing catalog.
    AD_PRICING_CATALOG_UPDATE = 'adPricingCatalog.update', // Allows updating an ad pricing catalog.
    AD_PRICING_CATALOG_DELETE = 'adPricingCatalog.delete', // Allows deleting an ad pricing catalog (soft delete).
    AD_PRICING_CATALOG_VIEW = 'adPricingCatalog.view', // Allows viewing ad pricing catalog information.
    AD_PRICING_CATALOG_RESTORE = 'adPricingCatalog.restore', // Allows restoring a deleted ad pricing catalog.
    AD_PRICING_CATALOG_HARD_DELETE = 'adPricingCatalog.hardDelete', // Allows permanently deleting an ad pricing catalog.
    AD_PRICING_CATALOG_CALCULATE_PRICE = 'adPricingCatalog.calculatePrice', // Allows calculating prices based on catalog rules.

    // ATTRACTION: Permissions related to attraction catalog management
    ATTRACTION_CREATE = 'attraction.create', // Allows creating a new attraction.
    ATTRACTION_UPDATE = 'attraction.update', // Allows updating an attraction.
    ATTRACTION_DELETE = 'attraction.delete', // Allows deleting an attraction (soft delete).
    ATTRACTION_VIEW = 'attraction.view', // Allows viewing attraction information.
    ATTRACTION_RESTORE = 'attraction.restore', // Allows restoring a deleted attraction.
    ATTRACTION_LIFECYCLE_CHANGE = 'attraction.lifecycle.change', // Allows changing attraction lifecycle state.
    ATTRACTION_HARD_DELETE = 'attraction.hardDelete', // Allows permanently deleting an attraction.

    // POINT_OF_INTEREST: Permissions related to point-of-interest catalog management (HOS-113).
    // Deliberately uses a single consistent `point-of-interest.*` prefix at both the
    // service and route layers, unlike attraction's split ATTRACTION_*/DESTINATION_*
    // gate inconsistency (HOS-113 T-014 deviation note) — do not replicate that split.
    POINT_OF_INTEREST_CREATE = 'pointOfInterest.create', // Allows creating a new point of interest.
    POINT_OF_INTEREST_UPDATE = 'pointOfInterest.update', // Allows updating a point of interest.
    POINT_OF_INTEREST_DELETE = 'pointOfInterest.delete', // Allows deleting a point of interest (soft delete).
    POINT_OF_INTEREST_VIEW = 'pointOfInterest.view', // Allows viewing point-of-interest information.
    POINT_OF_INTEREST_RESTORE = 'pointOfInterest.restore', // Allows restoring a deleted point of interest.
    POINT_OF_INTEREST_LIFECYCLE_CHANGE = 'pointOfInterest.lifecycle.change', // Allows changing point-of-interest lifecycle state.
    POINT_OF_INTEREST_HARD_DELETE = 'pointOfInterest.hardDelete', // Allows permanently deleting a point of interest.

    // POI_CATEGORY: Permissions related to the POI category catalog + POI assignment (HOS-139).
    // The assign/unassign/set-primary join operations reuse these (create≈assign,
    // delete≈unassign, update≈set-primary) rather than minting a dedicated "manage
    // assignment" permission — mirrors how POINT_OF_INTEREST_CREATE already covers
    // `addPointOfInterestToDestination` (spec §7.3).
    POI_CATEGORY_CREATE = 'poiCategory.create', // Allows creating a new POI category (also gates assign).
    POI_CATEGORY_UPDATE = 'poiCategory.update', // Allows updating a POI category (also gates set-primary).
    POI_CATEGORY_DELETE = 'poiCategory.delete', // Allows deleting a POI category (soft delete, also gates unassign).
    POI_CATEGORY_VIEW = 'poiCategory.view', // Allows viewing POI category information.
    POI_CATEGORY_RESTORE = 'poiCategory.restore', // Allows restoring a deleted POI category.
    POI_CATEGORY_HARD_DELETE = 'poiCategory.hardDelete', // Allows permanently deleting a POI category.

    // CLIENT_ACCESS_RIGHT: Permissions related to client access rights management
    CLIENT_ACCESS_RIGHT_CREATE = 'clientAccessRight.create', // Allows creating a new client access right.
    CLIENT_ACCESS_RIGHT_UPDATE = 'clientAccessRight.update', // Allows updating a client access right.
    CLIENT_ACCESS_RIGHT_DELETE = 'clientAccessRight.delete', // Allows deleting a client access right (soft delete).
    CLIENT_ACCESS_RIGHT_VIEW = 'clientAccessRight.view', // Allows viewing client access right information.
    CLIENT_ACCESS_RIGHT_RESTORE = 'clientAccessRight.restore', // Allows restoring a deleted client access right.
    CLIENT_ACCESS_RIGHT_HARD_DELETE = 'clientAccessRight.hardDelete', // Allows permanently deleting a client access right.
    CLIENT_ACCESS_RIGHT_GRANT = 'clientAccessRight.grant', // Allows granting access rights to clients.
    CLIENT_ACCESS_RIGHT_REVOKE = 'clientAccessRight.revoke', // Allows revoking access rights from clients.

    // CREDIT_NOTE: Permissions related to credit note management
    CREDIT_NOTE_CREATE = 'creditNote.create', // Allows creating a new credit note.
    CREDIT_NOTE_UPDATE = 'creditNote.update', // Allows updating a credit note.
    CREDIT_NOTE_DELETE = 'creditNote.delete', // Allows deleting a credit note (soft delete).
    CREDIT_NOTE_VIEW = 'creditNote.view', // Allows viewing credit note information.
    CREDIT_NOTE_RESTORE = 'creditNote.restore', // Allows restoring a deleted credit note.
    CREDIT_NOTE_HARD_DELETE = 'creditNote.hardDelete', // Allows permanently deleting a credit note.
    CREDIT_NOTE_ISSUE = 'creditNote.issue', // Allows issuing a credit note.
    CREDIT_NOTE_APPLY = 'creditNote.apply', // Allows applying a credit note to an invoice.
    CREDIT_NOTE_VOID = 'creditNote.void', // Allows voiding a credit note.

    // DESTINATION_REVIEW: Permissions related to destination review management (additional)
    DESTINATION_REVIEW_DELETE = 'destinationReview.delete', // Allows deleting a destination review (soft delete).
    DESTINATION_REVIEW_VIEW = 'destinationReview.view', // Allows viewing destination review information.
    DESTINATION_REVIEW_RESTORE = 'destinationReview.restore', // Allows restoring a deleted destination review.
    DESTINATION_REVIEW_HARD_DELETE = 'destinationReview.hardDelete', // Allows permanently deleting a destination review.
    DESTINATION_REVIEW_REPORT = 'destinationReview.report', // Allows reporting inappropriate reviews.

    // DISCOUNT_CODE_USAGE: Permissions related to discount code usage tracking (additional)
    // Note: DISCOUNT_CODE_USAGE_VIEW already exists in DISCOUNT_CODE section
    DISCOUNT_CODE_USAGE_CREATE = 'discountCodeUsage.create', // Allows creating a new discount code usage record.
    DISCOUNT_CODE_USAGE_UPDATE = 'discountCodeUsage.update', // Allows updating a discount code usage record.
    DISCOUNT_CODE_USAGE_DELETE = 'discountCodeUsage.delete', // Allows deleting a discount code usage record (soft delete).
    DISCOUNT_CODE_USAGE_RESTORE = 'discountCodeUsage.restore', // Allows restoring a deleted discount code usage record.
    DISCOUNT_CODE_USAGE_HARD_DELETE = 'discountCodeUsage.hardDelete', // Allows permanently deleting a discount code usage record.

    // EVENT_LOCATION: Permissions related to event location catalog management (additional)
    // Note: EVENT_LOCATION_UPDATE already exists in EVENT section
    EVENT_LOCATION_CREATE = 'eventLocation.create', // Allows creating a new event location.
    EVENT_LOCATION_DELETE = 'eventLocation.delete', // Allows deleting an event location (soft delete).
    EVENT_LOCATION_VIEW = 'eventLocation.view', // Allows viewing event location information.
    EVENT_LOCATION_RESTORE = 'eventLocation.restore', // Allows restoring a deleted event location.
    EVENT_LOCATION_HARD_DELETE = 'eventLocation.hardDelete', // Allows permanently deleting an event location.
    EVENT_LOCATION_LIFECYCLE_CHANGE = 'eventLocation.lifecycle.change', // Allows changing event location lifecycle state.

    // EVENT_ORGANIZER: Permissions related to event organizer catalog management
    EVENT_ORGANIZER_CREATE = 'eventOrganizer.create', // Allows creating a new event organizer.
    EVENT_ORGANIZER_UPDATE = 'eventOrganizer.update', // Allows updating an event organizer.
    EVENT_ORGANIZER_DELETE = 'eventOrganizer.delete', // Allows deleting an event organizer (soft delete).
    EVENT_ORGANIZER_VIEW = 'eventOrganizer.view', // Allows viewing event organizer information.
    EVENT_ORGANIZER_RESTORE = 'eventOrganizer.restore', // Allows restoring a deleted event organizer.
    EVENT_ORGANIZER_HARD_DELETE = 'eventOrganizer.hardDelete', // Allows permanently deleting an event organizer.
    EVENT_ORGANIZER_LIFECYCLE_CHANGE = 'eventOrganizer.lifecycle.change', // Allows changing event organizer lifecycle state.

    // EXCHANGE_RATE: Permissions related to exchange rate management
    EXCHANGE_RATE_VIEW = 'exchange_rate.view', // Allows viewing exchange rates.
    EXCHANGE_RATE_CREATE = 'exchange_rate.create', // Allows creating manual rate overrides.
    EXCHANGE_RATE_UPDATE = 'exchange_rate.update', // Allows updating exchange rates.
    EXCHANGE_RATE_DELETE = 'exchange_rate.delete', // Allows deleting manual rate overrides.
    EXCHANGE_RATE_CONFIG_UPDATE = 'exchange_rate.config.update', // Allows updating exchange rate configuration.
    EXCHANGE_RATE_FETCH = 'exchange_rate.fetch', // Allows triggering manual rate fetches.

    // INVOICE: Permissions related to invoice management
    INVOICE_CREATE = 'invoice.create', // Allows creating a new invoice.
    INVOICE_UPDATE = 'invoice.update', // Allows updating an invoice.
    INVOICE_DELETE = 'invoice.delete', // Allows deleting an invoice (soft delete).
    INVOICE_VIEW = 'invoice.view', // Allows viewing invoice information.
    INVOICE_RESTORE = 'invoice.restore', // Allows restoring a deleted invoice.
    INVOICE_HARD_DELETE = 'invoice.hardDelete', // Allows permanently deleting an invoice.
    INVOICE_GENERATE = 'invoice.generate', // Allows generating invoices.
    INVOICE_SEND = 'invoice.send', // Allows sending invoices to clients.
    INVOICE_VOID = 'invoice.void', // Allows voiding an invoice.
    INVOICE_MARK_PAID = 'invoice.markPaid', // Allows marking an invoice as paid.

    // INVOICE_LINE: Permissions related to invoice line item management
    INVOICE_LINE_CREATE = 'invoiceLine.create', // Allows creating a new invoice line item.
    INVOICE_LINE_UPDATE = 'invoiceLine.update', // Allows updating an invoice line item.
    INVOICE_LINE_DELETE = 'invoiceLine.delete', // Allows deleting an invoice line item (soft delete).
    INVOICE_LINE_VIEW = 'invoiceLine.view', // Allows viewing invoice line item information.
    INVOICE_LINE_RESTORE = 'invoiceLine.restore', // Allows restoring a deleted invoice line item.
    INVOICE_LINE_HARD_DELETE = 'invoiceLine.hardDelete', // Allows permanently deleting an invoice line item.

    // PAYMENT: Permissions related to payment processing
    PAYMENT_CREATE = 'payment.create', // Allows creating a new payment record.
    PAYMENT_UPDATE = 'payment.update', // Allows updating a payment record.
    PAYMENT_DELETE = 'payment.delete', // Allows deleting a payment record (soft delete).
    PAYMENT_VIEW = 'payment.view', // Allows viewing payment information.
    PAYMENT_RESTORE = 'payment.restore', // Allows restoring a deleted payment record.
    PAYMENT_HARD_DELETE = 'payment.hardDelete', // Allows permanently deleting a payment record.
    PAYMENT_PROCESS = 'payment.process', // Allows processing payments.
    PAYMENT_REFUND = 'payment.refund', // Allows processing payment refunds.
    PAYMENT_CANCEL = 'payment.cancel', // Allows canceling payments.

    // PAYMENT_METHOD: Permissions related to payment method management
    PAYMENT_METHOD_CREATE = 'paymentMethod.create', // Allows creating a new payment method.
    PAYMENT_METHOD_UPDATE = 'paymentMethod.update', // Allows updating a payment method.
    PAYMENT_METHOD_DELETE = 'paymentMethod.delete', // Allows deleting a payment method (soft delete).
    PAYMENT_METHOD_VIEW = 'paymentMethod.view', // Allows viewing payment method information.
    PAYMENT_METHOD_RESTORE = 'paymentMethod.restore', // Allows restoring a deleted payment method.
    PAYMENT_METHOD_HARD_DELETE = 'paymentMethod.hardDelete', // Allows permanently deleting a payment method.

    // PERMISSION: Permissions related to permission system management
    PERMISSION_CREATE = 'permission.create', // Allows creating a new permission.
    PERMISSION_UPDATE = 'permission.update', // Allows updating a permission.
    PERMISSION_DELETE = 'permission.delete', // Allows deleting a permission (soft delete).
    PERMISSION_VIEW = 'permission.view', // Allows viewing permission information.
    PERMISSION_RESTORE = 'permission.restore', // Allows restoring a deleted permission.
    PERMISSION_HARD_DELETE = 'permission.hardDelete', // Allows permanently deleting a permission.
    PERMISSION_ASSIGN = 'permission.assign', // Allows assigning permissions to roles/users.
    PERMISSION_REVOKE = 'permission.revoke', // Allows revoking permissions from roles/users.

    // POST_SPONSOR: Permissions related to post sponsor catalog management
    POST_SPONSOR_CREATE = 'postSponsor.create', // Allows creating a new post sponsor.
    POST_SPONSOR_UPDATE = 'postSponsor.update', // Allows updating a post sponsor.
    POST_SPONSOR_DELETE = 'postSponsor.delete', // Allows deleting a post sponsor (soft delete).
    POST_SPONSOR_VIEW = 'postSponsor.view', // Allows viewing post sponsor information.
    POST_SPONSOR_RESTORE = 'postSponsor.restore', // Allows restoring a deleted post sponsor.
    POST_SPONSOR_LIFECYCLE_CHANGE = 'postSponsor.lifecycle.change', // Allows changing post sponsor lifecycle state.
    POST_SPONSOR_HARD_DELETE = 'postSponsor.hardDelete', // Allows permanently deleting a post sponsor.

    // POST_SPONSORSHIP: Permissions related to post sponsorship contract management
    POST_SPONSORSHIP_CREATE = 'postSponsorship.create', // Allows creating a new post sponsorship contract.
    POST_SPONSORSHIP_UPDATE = 'postSponsorship.update', // Allows updating a post sponsorship contract.
    POST_SPONSORSHIP_DELETE = 'postSponsorship.delete', // Allows deleting a post sponsorship contract (soft delete).
    POST_SPONSORSHIP_VIEW = 'postSponsorship.view', // Allows viewing post sponsorship contract information.
    POST_SPONSORSHIP_RESTORE = 'postSponsorship.restore', // Allows restoring a deleted post sponsorship contract.
    POST_SPONSORSHIP_HARD_DELETE = 'postSponsorship.hardDelete', // Allows permanently deleting a post sponsorship contract.
    POST_SPONSORSHIP_STATUS_MANAGE = 'postSponsorship.status.manage', // Allows managing post sponsorship status (activate, pause, expire, cancel).

    // PURCHASE: Permissions related to purchase management
    PURCHASE_CREATE = 'purchase.create', // Allows creating a new purchase.
    PURCHASE_UPDATE = 'purchase.update', // Allows updating a purchase.
    PURCHASE_DELETE = 'purchase.delete', // Allows deleting a purchase (soft delete).
    PURCHASE_VIEW = 'purchase.view', // Allows viewing purchase information.
    PURCHASE_RESTORE = 'purchase.restore', // Allows restoring a deleted purchase.
    PURCHASE_HARD_DELETE = 'purchase.hardDelete', // Allows permanently deleting a purchase.
    PURCHASE_PROCESS = 'purchase.process', // Allows processing purchases.
    PURCHASE_CANCEL = 'purchase.cancel', // Allows canceling purchases.
    MANAGE_PURCHASES = 'purchase.manage', // Allows full management of purchases.

    // RECOMMENDATION: Permissions related to the personalized recommendations feed (SPEC-284)
    // Single always-own-scoped permission, no _ANY variant: a tourist can only ever view
    // THEIR OWN recommendation feed (there is no legitimate "view anyone's feed" admin use
    // case, unlike SPONSORSHIP_VIEW_OWN/_ANY). Mirrors the USER_VIEW_PROFILE precedent
    // (also always-own, single permission, no split) rather than the OWN/ANY pair pattern.
    RECOMMENDATION_VIEW = 'recommendation.view', // Allows viewing own personalized recommendations feed.

    // REFUND: Permissions related to refund management
    REFUND_CREATE = 'refund.create', // Allows creating a new refund.
    REFUND_UPDATE = 'refund.update', // Allows updating a refund.
    REFUND_DELETE = 'refund.delete', // Allows deleting a refund (soft delete).
    REFUND_VIEW = 'refund.view', // Allows viewing refund information.
    REFUND_RESTORE = 'refund.restore', // Allows restoring a deleted refund.
    REFUND_HARD_DELETE = 'refund.hardDelete', // Allows permanently deleting a refund.
    REFUND_PROCESS = 'refund.process', // Allows processing refunds.
    REFUND_APPROVE = 'refund.approve', // Allows approving refund requests.
    REFUND_REJECT = 'refund.reject', // Allows rejecting refund requests.

    // USER_BOOKMARK: Permissions related to user bookmark management
    USER_BOOKMARK_CREATE = 'userBookmark.create', // Allows creating a new user bookmark.
    USER_BOOKMARK_UPDATE = 'userBookmark.update', // Allows updating a user bookmark.
    USER_BOOKMARK_DELETE = 'userBookmark.delete', // Allows deleting a user bookmark (soft delete).
    USER_BOOKMARK_VIEW = 'userBookmark.view', // Allows viewing user bookmark information.
    USER_BOOKMARK_RESTORE = 'userBookmark.restore', // Allows restoring a deleted user bookmark.
    USER_BOOKMARK_HARD_DELETE = 'userBookmark.hardDelete', // Allows permanently deleting a user bookmark.
    USER_BOOKMARK_VIEW_ANY = 'userBookmark.viewAny', // Allows viewing any user's bookmarks (admin support).

    // USER_BOOKMARK_COLLECTION: Permissions related to user bookmark collection management
    USER_BOOKMARK_COLLECTION_CREATE = 'userBookmarkCollection.create', // Allows creating a new user bookmark collection.
    USER_BOOKMARK_COLLECTION_UPDATE = 'userBookmarkCollection.update', // Allows updating a user bookmark collection.
    USER_BOOKMARK_COLLECTION_DELETE = 'userBookmarkCollection.delete', // Allows deleting a user bookmark collection (soft delete).
    USER_BOOKMARK_COLLECTION_VIEW = 'userBookmarkCollection.view', // Allows viewing user bookmark collection information.
    USER_BOOKMARK_COLLECTION_VIEW_ANY = 'userBookmarkCollection.viewAny', // Allows viewing any user's bookmark collections (admin support).

    // BENEFIT_LISTING: Permissions related to benefit listing management
    BENEFIT_LISTING_CREATE = 'benefitListing.create', // Allows creating a new benefit listing.
    BENEFIT_LISTING_UPDATE = 'benefitListing.update', // Allows updating a benefit listing.
    BENEFIT_LISTING_DELETE = 'benefitListing.delete', // Allows deleting a benefit listing (soft delete).
    BENEFIT_LISTING_VIEW = 'benefitListing.view', // Allows viewing benefit listing information.
    BENEFIT_LISTING_RESTORE = 'benefitListing.restore', // Allows restoring a deleted benefit listing.
    BENEFIT_LISTING_HARD_DELETE = 'benefitListing.hardDelete', // Allows permanently deleting a benefit listing.
    BENEFIT_LISTING_SOFT_DELETE_VIEW = 'benefitListing.softDelete.view', // Allows viewing soft-deleted benefit listings.
    BENEFIT_LISTING_STATUS_MANAGE = 'benefitListing.status.manage', // Allows managing benefit listing status.

    // NEWSLETTER: Permissions related to newsletter campaign and subscriber management (SPEC-101)
    NEWSLETTER_CAMPAIGN_VIEW = 'newsletter.campaign.view', // Allows viewing newsletter campaigns and their deliveries.
    NEWSLETTER_CAMPAIGN_WRITE = 'newsletter.campaign.write', // Allows creating, editing, and deleting draft newsletter campaigns.
    NEWSLETTER_CAMPAIGN_SEND = 'newsletter.campaign.send', // Allows dispatching a campaign (test send, real send, and cancellation).

    NEWSLETTER_SCHEDULE_VIEW = 'newsletter.schedule.view', // Allows viewing recurring newsletter schedules and their runs.
    NEWSLETTER_SCHEDULE_WRITE = 'newsletter.schedule.write', // Allows creating schedules and editing their versions and recurrence.
    NEWSLETTER_SCHEDULE_MANAGE = 'newsletter.schedule.manage', // Allows changing schedule lifecycle and skip controls.
    NEWSLETTER_SUBSCRIBER_VIEW = 'newsletter.subscriber.view', // Allows admin listing of newsletter subscribers.

    // NOTIFICATION: Permissions related to notification management
    NOTIFICATION_CREATE = 'notification.create', // Allows creating a new notification.
    NOTIFICATION_UPDATE = 'notification.update', // Allows updating a notification.
    NOTIFICATION_DELETE = 'notification.delete', // Allows deleting a notification (soft delete).
    NOTIFICATION_VIEW = 'notification.view', // Allows viewing notification information.
    NOTIFICATION_RESTORE = 'notification.restore', // Allows restoring a deleted notification.
    NOTIFICATION_HARD_DELETE = 'notification.hardDelete', // Allows permanently deleting a notification.
    NOTIFICATION_SOFT_DELETE_VIEW = 'notification.softDelete.view', // Allows viewing soft-deleted notifications.
    NOTIFICATION_SEND = 'notification.send', // Allows sending notifications.
    NOTIFICATION_STATUS_MANAGE = 'notification.status.manage', // Allows managing notification status.
    NOTIFICATION_TEMPLATE_PREVIEW = 'notification.template.preview', // Allows previewing every email template in the admin email previewer (HOS-2519). Read-only, fictional sample data.

    // PROFESSIONAL_SERVICE: Permissions related to professional service management
    PROFESSIONAL_SERVICE_CREATE = 'professionalService.create', // Allows creating a new professional service.
    PROFESSIONAL_SERVICE_UPDATE = 'professionalService.update', // Allows updating a professional service.
    PROFESSIONAL_SERVICE_DELETE = 'professionalService.delete', // Allows deleting a professional service (soft delete).
    PROFESSIONAL_SERVICE_VIEW = 'professionalService.view', // Allows viewing professional service information.
    PROFESSIONAL_SERVICE_RESTORE = 'professionalService.restore', // Allows restoring a deleted professional service.
    PROFESSIONAL_SERVICE_HARD_DELETE = 'professionalService.hardDelete', // Allows permanently deleting a professional service.
    PROFESSIONAL_SERVICE_SOFT_DELETE_VIEW = 'professionalService.softDelete.view', // Allows viewing soft-deleted professional services.
    PROFESSIONAL_SERVICE_STATUS_MANAGE = 'professionalService.status.manage', // Allows managing professional service status.

    // PROFESSIONAL_SERVICE_ORDER: Permissions related to professional service order management
    PROFESSIONAL_SERVICE_ORDER_CREATE = 'professionalServiceOrder.create', // Allows creating a new professional service order.
    PROFESSIONAL_SERVICE_ORDER_UPDATE = 'professionalServiceOrder.update', // Allows updating a professional service order.
    PROFESSIONAL_SERVICE_ORDER_DELETE = 'professionalServiceOrder.delete', // Allows deleting a professional service order (soft delete).
    PROFESSIONAL_SERVICE_ORDER_VIEW = 'professionalServiceOrder.view', // Allows viewing professional service order information.
    PROFESSIONAL_SERVICE_ORDER_RESTORE = 'professionalServiceOrder.restore', // Allows restoring a deleted professional service order.
    PROFESSIONAL_SERVICE_ORDER_HARD_DELETE = 'professionalServiceOrder.hardDelete', // Allows permanently deleting a professional service order.
    PROFESSIONAL_SERVICE_ORDER_SOFT_DELETE_VIEW = 'professionalServiceOrder.softDelete.view', // Allows viewing soft-deleted professional service orders.
    PROFESSIONAL_SERVICE_ORDER_STATUS_MANAGE = 'professionalServiceOrder.status.manage', // Allows managing professional service order status.

    // BENEFIT_PARTNER: Permissions related to benefit partner management
    BENEFIT_PARTNER_CREATE = 'benefitPartner.create', // Allows creating a new benefit partner.
    BENEFIT_PARTNER_UPDATE = 'benefitPartner.update', // Allows updating a benefit partner.
    BENEFIT_PARTNER_DELETE = 'benefitPartner.delete', // Allows deleting a benefit partner (soft delete).
    BENEFIT_PARTNER_VIEW = 'benefitPartner.view', // Allows viewing benefit partner information.
    BENEFIT_PARTNER_RESTORE = 'benefitPartner.restore', // Allows restoring a deleted benefit partner.
    BENEFIT_PARTNER_HARD_DELETE = 'benefitPartner.hardDelete', // Allows permanently deleting a benefit partner.
    BENEFIT_PARTNER_SOFT_DELETE_VIEW = 'benefitPartner.softDelete.view', // Allows viewing soft-deleted benefit partners.
    BENEFIT_PARTNER_STATUS_MANAGE = 'benefitPartner.status.manage', // Allows managing benefit partner status.

    // TOURIST_SERVICE: Permissions related to tourist service management
    TOURIST_SERVICE_CREATE = 'touristService.create', // Allows creating a new tourist service.
    TOURIST_SERVICE_UPDATE = 'touristService.update', // Allows updating a tourist service.
    TOURIST_SERVICE_DELETE = 'touristService.delete', // Allows deleting a tourist service (soft delete).
    TOURIST_SERVICE_VIEW = 'touristService.view', // Allows viewing tourist service information.
    TOURIST_SERVICE_RESTORE = 'touristService.restore', // Allows restoring a deleted tourist service.
    TOURIST_SERVICE_HARD_DELETE = 'touristService.hardDelete', // Allows permanently deleting a tourist service.
    TOURIST_SERVICE_SOFT_DELETE_VIEW = 'touristService.softDelete.view', // Allows viewing soft-deleted tourist services.
    TOURIST_SERVICE_STATUS_MANAGE = 'touristService.status.manage', // Allows managing tourist service status.

    // SERVICE_ORDER: Permissions related to professional service order management
    SERVICE_ORDER_CREATE = 'serviceOrder.create', // Allows creating a new service order.
    SERVICE_ORDER_UPDATE = 'serviceOrder.update', // Allows updating a service order.
    SERVICE_ORDER_DELETE = 'serviceOrder.delete', // Allows deleting a service order (soft delete).
    SERVICE_ORDER_VIEW = 'serviceOrder.view', // Allows viewing service order information.
    SERVICE_ORDER_RESTORE = 'serviceOrder.restore', // Allows restoring a deleted service order.
    SERVICE_ORDER_HARD_DELETE = 'serviceOrder.hardDelete', // Allows permanently deleting a service order.
    SERVICE_ORDER_SOFT_DELETE_VIEW = 'serviceOrder.softDelete.view', // Allows viewing soft-deleted service orders.
    SERVICE_ORDER_STATUS_MANAGE = 'serviceOrder.status.manage', // Allows managing service order status (start, complete, cancel, refund).
    SERVICE_ORDER_DELIVERABLES_MANAGE = 'serviceOrder.deliverables.manage', // Allows managing service order deliverables and revisions.
    SERVICE_ORDER_PRICING_MANAGE = 'serviceOrder.pricing.manage', // Allows managing service order pricing and charges.

    // REVALIDATION: Permissions related to on-demand ISR revalidation management
    REVALIDATION_TRIGGER = 'revalidation.trigger', // Allows triggering on-demand revalidation of cached pages.
    REVALIDATION_CONFIG_VIEW = 'revalidation.config.view', // Allows viewing revalidation configuration per entity type.
    REVALIDATION_CONFIG_EDIT = 'revalidation.config.edit', // Allows editing revalidation configuration (intervals, debounce, enabled).
    REVALIDATION_LOG_VIEW = 'revalidation.log.view', // Allows viewing the revalidation audit log.

    // MEDIA: Cross-entity media management permissions (Cloudinary-backed uploads/deletes)
    MEDIA_UPLOAD = 'media.upload', // Allows uploading media files via /admin/media/upload or /protected/media/upload. Entity-specific permission is enforced by the handler based on request body (target + role).
    MEDIA_DELETE = 'media.delete', // Allows deleting media files via /admin/media. Entity-specific permission is enforced by the handler based on publicId path.

    // CONVERSATION: Permissions related to guest-owner in-platform messaging (SPEC-085)
    CONVERSATION_VIEW_OWN = 'conversation.view.own', // Allows viewing conversations the actor is a participant of (guest or owner).
    CONVERSATION_VIEW_ANY = 'conversation.view.any', // Allows viewing any individual conversation regardless of participant.
    CONVERSATION_VIEW_ALL = 'conversation.viewAll', // Allows listing all conversations across all accommodations (admin inbox).
    CONVERSATION_REPLY_OWN = 'conversation.reply.own', // Allows sending a reply in a conversation the actor participates in.
    CONVERSATION_REPLY_ANY = 'conversation.reply.any', // Allows sending a reply in any conversation (admin impersonation / support).
    CONVERSATION_UPDATE_STATUS_OWN = 'conversation.updateStatus.own', // Allows closing or re-opening conversations the actor owns.
    CONVERSATION_UPDATE_STATUS_ANY = 'conversation.updateStatus.any', // Allows changing the status of any conversation (admin moderation).
    CONVERSATION_BLOCK_OWN = 'conversation.block.own', // Allows blocking a conversation the actor (owner) is a participant of.
    CONVERSATION_BLOCK_ANY = 'conversation.block.any', // Allows blocking any conversation (admin abuse prevention).
    CONVERSATION_DELETE_ANY = 'conversation.delete.any', // Allows soft-deleting any conversation (admin only; no self-service delete in MVP).

    // Tag System (SPEC-086)
    // User-Tag permissions (19)
    // Note: TAG_USER_UPDATE_ANY is intentionally excluded (D-012 — super-admin moderation is delete-only).
    // Note: TAG_SYSTEM_ASSIGN is intentionally excluded (D-017 — any authenticated user assigns SYSTEM tags via TAG_ASSIGN_ADD).
    TAG_INTERNAL_CREATE = 'tag.internal.create', // Allows creating INTERNAL tags (operational labels: Spam, Fraud, Urgente).
    TAG_INTERNAL_UPDATE = 'tag.internal.update', // Allows updating INTERNAL tags.
    TAG_INTERNAL_DELETE = 'tag.internal.delete', // Allows deleting INTERNAL tags.
    TAG_INTERNAL_VIEW = 'tag.internal.view', // Allows viewing INTERNAL tags in picker and admin UI.
    TAG_INTERNAL_ASSIGN = 'tag.internal.assign', // Allows applying INTERNAL tags to entities.
    TAG_SYSTEM_CREATE = 'tag.system.create', // Allows creating SYSTEM tags (shared organizational tags for all authenticated users).
    TAG_SYSTEM_UPDATE = 'tag.system.update', // Allows updating SYSTEM tags.
    TAG_SYSTEM_DELETE = 'tag.system.delete', // Allows deleting SYSTEM tags.
    TAG_SYSTEM_VIEW = 'tag.system.view', // Allows viewing SYSTEM tags in admin context.
    TAG_USER_CREATE = 'tag.user.create', // Allows creating own USER tags (subject to per-user quota).
    TAG_USER_UPDATE_OWN = 'tag.user.updateOwn', // Allows updating own USER tags.
    TAG_USER_DELETE_OWN = 'tag.user.deleteOwn', // Allows deleting own USER tags.
    TAG_USER_VIEW_OWN = 'tag.user.viewOwn', // Allows viewing own USER tag pool (all lifecycle states).
    TAG_USER_DELETE_ANY = 'tag.user.deleteAny', // Allows deleting any user's USER tag (super-admin moderation only).
    TAG_VIEW_ALL_USER_TAGS = 'tag.viewAllUserTags', // Allows browsing all USER tags across users (super-admin moderation view).
    TAG_VIEW_ALL_ASSIGNMENTS = 'tag.viewAllAssignments', // Allows viewing all r_entity_tag assignments with assignedById attribution (super-admin).
    TAG_ASSIGN_VIEW = 'tag.assign.view', // Allows viewing own assignments on any entity.
    TAG_ASSIGN_ADD = 'tag.assign.add', // Allows applying a visible tag (SYSTEM or own USER) to an accessible entity.
    TAG_ASSIGN_REMOVE = 'tag.assign.remove', // Allows removing own tag assignment from an entity.

    // PostTag permissions (5)
    POST_TAG_CREATE = 'postTag.create', // Allows creating PostTags (public blog post categorization).
    POST_TAG_UPDATE = 'postTag.update', // Allows updating PostTags.
    POST_TAG_DELETE = 'postTag.delete', // Allows hard-deleting PostTags (shows impact count before deletion).
    POST_TAG_VIEW = 'postTag.view', // Allows viewing PostTags in admin context (including INACTIVE/ARCHIVED).
    POST_TAG_ASSIGN = 'postTag.assign', // Allows assigning or unassigning PostTags on a post.

    // PLATFORM SETTINGS V1 (SPEC-156): finer-grained gates for the reorganized
    // Plataforma / Comercial / Mi cuenta / Mi facturación areas. Coexist with
    // existing SETTINGS_MANAGE / SYSTEM_MAINTENANCE_MODE / BILLING_READ_ALL /
    // BILLING_MANAGE — V1 adds these for new routes; legacy routes keep the
    // existing permissions.
    SETTINGS_GENERAL_VIEW = 'settings.general.view', // Allows viewing Plataforma → Configuración general (SEO defaults, etc.). Read-only gate.
    SETTINGS_GENERAL_WRITE = 'settings.general.write', // Allows editing Plataforma → Configuración general (SEO defaults, etc.).
    MAINTENANCE_MODE_WRITE = 'system.maintenanceMode.write', // Allows writing maintenance mode + global announcements (Plataforma → Configuración crítica). SUPER_ADMIN-only.
    BILLING_SETTINGS_VIEW = 'billing.settings.view', // Allows viewing Comercial → Configuración billing (trial/payment/webhook/notification fields).
    BILLING_SETTINGS_WRITE = 'billing.settings.write', // Allows editing Comercial → Configuración billing.
    // HOS-1457 AC:V5:8: action 15, subscription inspection, and own-billing access.
    LISTING_FOREIGN_CONTENT_EDIT = 'listing.foreignContent.edit', // Allows editing another owner's listing content across all three verticals (action 15).
    LISTING_MODERATE = 'listing.moderate', // Allows moderating any listing in two levels (fix request or take-down) and lifting it; NUCLEO/08 §3 action 13 (AUT-113), the same permission that moderates a partner presence.
    LISTING_LOCATION_EXCEPTION_MANAGE = 'listing.locationException.manage', // Allows granting/removing the one-address-rule exception of an accommodation or venue (HOS-1810) and reading the repeated-address report. Vertical-agnostic, like listing.moderate.
    LISTING_PURGE_ON_REQUEST = 'listing.purgeOnRequest', // Allows purging another owner's listing at the owner's request, with a reason (PB12); NUCLEO/08 §3 action 23.
    USER_CLOSE_ON_REQUEST = 'user.closeOnRequest', // Allows closing another person's account at their request, with a reason: pseudonymizes it and removes its credentials; NUCLEO/08 §3 action 24.
    BILLING_SUBSCRIPTION_INSPECT = 'billing.subscription.inspect', // Allows inspecting another account's subscription.
    BILLING_VIEW_OWN = 'billing.viewOwn', // Allows reading the account's own billing.
    BILLING_SETTLE_EXTERNAL = 'billing.settleExternal', // Allows settling a charge or a refund that already happened outside our flow (RF4 and the P1 settlement); NUCLEO/08 §3 action 14.
    BILLING_PROVIDER_WATCH_MANAGE = 'billing.providerWatch.manage', // Allows authorizing the provider watch battery's monthly production run and accepting a changed response shape (HOS-1512). SUPER_ADMIN-only.
    BILLING_CANCEL_SUBSCRIPTION = 'billing.cancelSubscription', // Allows cancelling a subscription with administrative action 8 (NUCLEO/08 §3); with the revocation motive it runs S36.
    BILLING_LIFT_RECONCILIATION_MARK = 'billing.liftReconciliationMark', // Allows lifting one reconciliation mark (S15) with administrative action 7 (NUCLEO/08 §3), resolving without refund only the hung payments the person names. SUPER_ADMIN-only.
    BILLING_REFUND = 'billing.refund', // Allows confirming a refund request so it is sent to the provider (RF2) with administrative action 13 (NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_REGISTER_MANUAL_PAYMENT = 'billing.registerManualPayment', // Allows registering a manual payment with administrative action 3 (NUCLEO/08 §3): MP1, and later MP4 and MP6. SUPER_ADMIN-only.
    BILLING_DECLARE_MANUAL_UNPAID = 'billing.declareManualUnpaid', // Allows confirming that a manual installment was not paid with administrative action 4 (NUCLEO/08 §3): MP2 suspends the subscription. SUPER_ADMIN-only.
    TRIAL_EXTEND = 'trial.extend', // Allows extending another person's running trial past the ceiling with a mandatory reason (action 11, HOS-1445). SUPER_ADMIN-only.
    USER_MANAGE_SUPER_ADMIN_ROLE = 'user.manageSuperAdminRole', // Allows assigning or removing the SUPER_ADMIN role with administrative action 26 (NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_GRANT_COMPLIMENTARY = 'billing.grantComplimentary', // Allows granting or revoking a temporary courtesy (action 1) and granting, anchoring or revoking a permanent grant (action 2): one permission for both (DEC-GRANT-002). SUPER_ADMIN-only.
    BILLING_MANAGE_PROMO_CODES = 'billing.managePromoCodes', // Allows creating or closing a promotional code (administrative action 21, NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_SET_CYCLE_PRICE = 'billing.setCyclePrice', // Allows setting the price of one billing cycle of a plan version with no customers (administrative action 19, NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_PUBLISH_ADDON_VERSION = 'billing.publishAddonVersion', // Allows publishing an addon version with its price (administrative action 20, NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_MIGRATE_PLAN = 'billing.migratePlan', // Allows announcing or cancelling the migration of a retired plan version's customers (administrative action 17, NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_PAUSE_SUBSCRIPTION = 'billing.pauseSubscription', // Allows pausing or resuming a customer's subscription (administrative action 9, NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_CHANGE_SUBSCRIPTION_PLAN = 'billing.changeSubscriptionPlan', // Allows changing a customer's subscription plan (administrative action 10, NUCLEO/08 §3). SUPER_ADMIN-only.
    BILLING_MANAGE_REFERRALS = 'billing.manageReferrals', // Allows listing referrals, voiding a referral or a pending reward, and editing the referral program values (HOS-3059). SUPER_ADMIN-only by role grant.
    BILLING_MANAGE_AGREEMENTS = 'billing.manageAgreements', // Allows building and offering commercial agreements, private plans and their settings (NUCLEO/08 §3 action 28, HOS-2211). Seeded to SUPER_ADMIN only and assignable to others.
    COMMERCIAL_PROPOSAL_MANAGE = 'commercialProposal.manage', // Allows building, issuing, sending and answering commercial proposals (HOS-3250). One permission for the whole module; seeded to SUPER_ADMIN only and assignable to others.
    USER_UPDATE_SELF = 'user.update.self', // Umbrella gate for the Mi cuenta area (Perfil, Preferencias, Notificaciones, Seguridad, Etiquetas). Distinct from USER_UPDATE_ANY (admin-on-other) and USER_UPDATE_PROFILE (legacy alias kept for back-compat).
    AI_SETTINGS_MANAGE = 'ai.settings.manage', // Allows managing AI provider credentials, settings, prompts, and usage reports (Plataforma → IA). SUPER_ADMIN-only (SPEC-173).
    AI_CONVERSATION_VIEW_ANY = 'aiConversation.viewAny', // Allows reading the listing AI chat conversations of any listing, anonymised and with personal data redacted (HOS-2075). SUPER_ADMIN-only.
    MCP_ACTIVITY_VIEW = 'mcpActivity.view', // Allows reading every user's assistant (MCP) tool calls in the admin log: user, tool, outcome, client and raw error code (HOS-2349, decision D-15). SUPER_ADMIN-only; ADMIN does not hold it.
    WHATSAPP_LINK_REVIEW_MANAGE = 'whatsapp.linkReview.manage', // Allows reviewing the WhatsApp link review requests (a number linked to another account asks to be freed) and revoking the old link or rejecting the request, with a mandatory reason (HOS-2939 D-4). SUPER_ADMIN-only at first.
    FEATURE_FLAG_MANAGE = 'platform.featureFlag.manage', // Allows managing feature flags (create, edit, toggle kill-switch, view audit). SUPER_ADMIN-only (SPEC-276).

    // REDIRECTABLE QR CODES (HOS-981): the Plataforma → Códigos QR manager.
    //
    // ## Why a family of its own rather than the borrowed SETTINGS_MANAGE
    //
    // PR 1 leaned on `SETTINGS_MANAGE` because no route existed yet, and a
    // permission with nothing behind it is a `role_permission` row nobody can
    // explain later. Six routes exist now, and the borrowed gate has a concrete
    // cost: handing the QR manager to somebody in marketing means also handing
    // them SEO defaults, system tags and everything else `SETTINGS_MANAGE`
    // opens. These four are what make that delegation possible without it.
    //
    // ## Spelling
    //
    // `platform.qrCode.*`, following `platform.featureFlag.manage` directly
    // above — same area of the panel, same shape. Note that
    // `permission-naming-convention.guard.test.ts` freezes 13 values whose
    // `first.second` segments merge into an EXISTING family prefix
    // (`event.organizer.*` shadowing `eventOrganizer.*`). `platform.qrCode.*`
    // merges to `platformqrcode`, which is nobody's family prefix, so it does
    // not join that list — exactly like the feature-flag value above.
    //
    // ## Four verbs, not one `manage`
    //
    // The read half is what a marketing or content person needs to find a
    // printed code and download its image, and it is worth being able to grant
    // that WITHOUT the ability to repoint every sticker in the province.
    // `view` covers list, detail AND download: a download renders an existing
    // row and writes nothing. There is no `hardDelete` because the delete route
    // is soft-only by construction — the slug stays reserved forever (it is
    // already printed) and the recorded scans stay attached to it.
    QR_CODE_VIEW = 'platform.qrCode.view', // Allows listing, viewing and downloading redirectable QR codes (HOS-981).
    QR_CODE_CREATE = 'platform.qrCode.create', // Allows creating a redirectable QR code (HOS-981).
    QR_CODE_UPDATE = 'platform.qrCode.update', // Allows editing a QR code — above all its target URL, which is the entity's whole purpose (HOS-981).
    QR_CODE_DELETE = 'platform.qrCode.delete', // Allows soft-deleting a QR code (HOS-981). No hard delete exists: the slug is already printed.

    // MODERATION: Content auto-moderation permissions (SPEC-195)
    MODERATION_TERM_VIEW = 'moderation.term.view', // Allows viewing moderation terms and the term list.
    MODERATION_TERM_CREATE = 'moderation.term.create', // Allows creating a new moderation term (word or domain).
    MODERATION_TERM_UPDATE = 'moderation.term.update', // Allows updating an existing moderation term.
    MODERATION_TERM_DELETE = 'moderation.term.delete', // Allows soft-deleting a moderation term.
    MODERATION_TERM_RESTORE = 'moderation.term.restore', // Allows restoring a soft-deleted moderation term.
    MODERATION_TERM_HARD_DELETE = 'moderation.term.hardDelete', // Allows permanently deleting a moderation term.
    MODERATION_THRESHOLD_VIEW = 'moderation.threshold.view', // Allows viewing moderation threshold configuration.
    MODERATION_THRESHOLD_UPDATE = 'moderation.threshold.update', // Allows updating moderation threshold values (pending/reject).
    MODERATION_THRESHOLD_RESTORE = 'moderation.threshold.restore', // Allows restoring a soft-deleted moderation threshold.
    MODERATION_THRESHOLD_HARD_DELETE = 'moderation.threshold.hardDelete', // Allows permanently deleting a moderation threshold.

    // venue / EXPERIENCE: the per-vertical replacement for the retired
    // shared permission family that named both verticals at once (HOS-1077 / HOS-1417).
    //
    // ## Why these exist
    //
    // That family named TWO product verticals at once, so it was impossible to
    // grant edit rights over venue without also granting them over
    // experiences: a restaurant moderator could moderate excursions too.
    // Accommodation never had that problem — it is one vertical with its own
    // family. These 14 give venue and experience the same vocabulary.
    //
    // ## Deliberate shape: 7 each, NOT 64 each
    //
    // This replaced the seven old permissions, without aligning with accommodation's 64.
    // Roughly 14 of accommodation's 64 are per-SECTION listing permissions
    // (`amenities.edit`, `basicInfo.edit`, `faqs.edit`, `gallery.manage`, …)
    // that SPEC-253 D2=b deliberately collapsed into one owner permission.
    // Others correspond to functionality venue and experience do not have
    // (`occupancy.manage`, `iaContent.approve`, `location.exact.view`), and a
    // permission no route ever demands is dead letter.
    //
    // ## Spelling
    //
    // Two segments, camelCase second segment — matching the retired family's
    // spelling. A dotted third segment would
    // add a dual-spelled family to the baseline frozen by
    // `permission-naming-convention.guard.test.ts`.
    //
    VENUE_EDIT_OWN = 'venue.editOwn', // Allows a VENUE_OWNER to edit their own venue listing.
    VENUE_CREATE = 'venue.create', // Allows creating a new venue listing.
    VENUE_VIEW_ALL = 'venue.viewAll', // Allows viewing all venue listings (including private/draft).
    VENUE_EDIT_ALL = 'venue.editAll', // Allows editing any venue listing regardless of ownership.
    VENUE_DELETE = 'venue.delete', // Allows soft-deleting any venue listing.
    VENUE_MODERATE_REVIEW = 'venue.moderateReview', // Allows moderating reviews written ABOUT a venue listing.
    VENUE_REVIEW_CREATE = 'venue.createReview', // Allows creating a review for a venue listing.
    VENUE_MODERATION_CHANGE = 'venue.moderationChange', // Allows changing the moderation state of a venue listing.
    VENUE_VERIFY = 'venue.verify', // Verify/unverify venues (admin-only, HOS-3048).

    EXPERIENCE_EDIT_OWN = 'experience.editOwn', // Allows an EXPERIENCE_OWNER to edit their own experience listing.
    EXPERIENCE_CREATE = 'experience.create', // Allows creating a new experience listing.
    EXPERIENCE_VIEW_ALL = 'experience.viewAll', // Allows viewing all experience listings (including private/draft).
    EXPERIENCE_EDIT_ALL = 'experience.editAll', // Allows editing any experience listing regardless of ownership.
    EXPERIENCE_DELETE = 'experience.delete', // Allows soft-deleting any experience listing.
    EXPERIENCE_MODERATE_REVIEW = 'experience.moderateReview', // Allows moderating reviews written ABOUT an experience listing.
    EXPERIENCE_REVIEW_CREATE = 'experience.createReview', // Allows creating a review for an experience listing.
    EXPERIENCE_MODERATION_CHANGE = 'experience.moderationChange', // Allows changing the moderation state of an experience LISTING.
    EXPERIENCE_VERIFY = 'experience.verify', // Verify/unverify experiences (admin-only, HOS-3048).

    // PARTNER: Partners program (SPEC-271)
    PARTNER_CREATE = 'partner.create', // Allows creating a new partner.
    PARTNER_UPDATE = 'partner.update', // Allows updating a partner.
    PARTNER_DELETE = 'partner.delete', // Allows soft-deleting a partner.
    PARTNER_VIEW_ALL = 'partner.viewAll', // Allows viewing all partners (admin).
    PARTNER_MANAGE = 'partner.manage', // Allows managing partner (create, update, delete, send link, manual payment).
    PARTNER_RESOLVE_APPLICATION = 'partner.resolveApplication', // Allows resolving a partner application (approve, reject, cancel the wait): administrative action 5.
    PARTNER_CONFIGURE_BILLING = 'partner.configureBilling', // Allows action 6 to configure a Partner plan and manual payment; SUPER_ADMIN-only (AC:V7:17, ACC:6).
    PARTNER_EMPTY_PRESENCE = 'partner.emptyPresence', // Allows action 25 to empty a Partner presence at its owner's request (AC:V8b:6, ACC:25).
    PARTNER_EDIT_OWN = 'partner.editOwn', // Allows the owner of a partner to edit their own listing (the partner owner family, V7 step 3).

    // PARTNER_TYPE: admin-managed partner type catalog (HOS-2336). The public
    // catalog read needs no permission. Grouped under the PARTNER permission
    // category by key prefix.
    PARTNER_TYPE_VIEW = 'partnerType.view', // Admin: list partner types, active or not.
    PARTNER_TYPE_CREATE = 'partnerType.create', // Admin: create a partner type.
    PARTNER_TYPE_UPDATE = 'partnerType.update', // Admin: edit or deactivate a partner type.
    PARTNER_TYPE_DELETE = 'partnerType.delete', // Admin: soft-delete an unused partner type.
    PARTNER_TYPE_RESTORE = 'partnerType.restore', // Admin: restore a soft-deleted partner type.

    // ALLIANCE_LEAD: Alliance leads admin inbox — partner/sponsor/editor/service_provider (HOS-277)
    ALLIANCE_LEAD_VIEW_ALL = 'allianceLead.viewAll', // Allows viewing all alliance leads (admin inbox, filterable by kind/status).
    ALLIANCE_LEAD_MANAGE = 'allianceLead.manage', // Allows approving/rejecting an alliance lead (mark-handled) with an admin note.

    // HOST_TRADE: Admin-curated host trades/services directory (SPEC-241). Host-only read perk; admin-only CRUD.
    HOST_TRADE_VIEW = 'hostTrade.view', // Allows an authenticated host to read active trade listings for their accommodation destinations.
    HOST_TRADE_CREATE = 'hostTrade.create', // Admin: create a trade entry.
    HOST_TRADE_UPDATE = 'hostTrade.update', // Admin: update a trade entry.
    HOST_TRADE_DELETE = 'hostTrade.delete', // Admin: soft-delete a trade entry.
    HOST_TRADE_RESTORE = 'hostTrade.restore', // Admin: restore a soft-deleted trade entry.
    HOST_TRADE_HARD_DELETE = 'hostTrade.hardDelete', // Admin: permanently delete a trade entry.
    HOST_TRADE_VIEW_ALL = 'hostTrade.viewAll', // Admin: list all trades including inactive/soft-deleted.

    // HOST_TRADE_CATEGORY: admin-managed provider trade category catalog (HOS-919).
    // The same set gates the category groups: both tables are one catalog. The
    // public catalog read needs no permission. Grouped under the HOST_TRADE
    // permission category by key prefix.
    HOST_TRADE_CATEGORY_VIEW = 'hostTradeCategory.view', // Admin: list catalog groups and categories, active or not.
    HOST_TRADE_CATEGORY_CREATE = 'hostTradeCategory.create', // Admin: create a catalog group or category.
    HOST_TRADE_CATEGORY_UPDATE = 'hostTradeCategory.update', // Admin: edit or deactivate a catalog group or category.
    HOST_TRADE_CATEGORY_DELETE = 'hostTradeCategory.delete', // Admin: soft-delete an unused catalog group or category.
    HOST_TRADE_CATEGORY_RESTORE = 'hostTradeCategory.restore', // Admin: restore a soft-deleted catalog group or category.

    // HOST_TRADE benefit usage + reviews (HOS-376). Split along the lines that
    // matter operationally: seeing the moderation queue is not the authority to
    // decide on it, and neither is the same as lifting an anti-abuse suspension.
    // The provider's own actions (declare, confirm, reply) get NO permission —
    // they are gated by row ownership via /protected/host-trades/mine, since an
    // approved provider stays a plain USER (HOS-278 AC-7).
    HOST_TRADE_REVIEW_CREATE = 'hostTrade.review.create', // Host: rate a provider they have a confirmed benefit usage with.
    HOST_TRADE_REVIEW_VIEW_ALL = 'hostTrade.review.viewAll', // Admin: list reviews and replies in any moderation state.
    HOST_TRADE_REVIEW_MODERATE = 'hostTrade.review.moderate', // Admin: approve/reject a review or a provider reply.
    HOST_TRADE_USAGE_VIEW_ALL = 'hostTrade.usage.viewAll', // Admin: list benefit-usage records across all providers.
    HOST_TRADE_USAGE_MANAGE = 'hostTrade.usage.manage', // Admin: apply or lift a provider's declaration suspension.

    // SOCIAL: Social media publish pipeline permissions (SPEC-254).
    // Governs the full editorial lifecycle: GPT draft ingestion → admin review → scheduling → Make.com dispatch.
    SOCIAL_POST_VIEW = 'socialPost.view', // Allows viewing social posts in the admin panel (list + detail).
    SOCIAL_POST_CREATE = 'socialPost.create', // Allows creating social post drafts manually (outside GPT flow).
    SOCIAL_POST_UPDATE = 'socialPost.update', // Allows updating social post content (caption, hashtags, targets).
    SOCIAL_POST_APPROVE = 'socialPost.approve', // Allows approving, rejecting, or requesting changes on social posts in NEEDS_REVIEW state.
    SOCIAL_POST_SCHEDULE = 'socialPost.schedule', // Allows scheduling an approved post (set scheduledAt / mark-ready / recurrence config).
    SOCIAL_POST_PAUSE = 'socialPost.pause', // Allows pausing and unpausing approved, scheduled, or ready-to-publish posts.
    SOCIAL_POST_ARCHIVE = 'socialPost.archive', // Allows archiving (soft-deleting) a social post.
    SOCIAL_POST_HARD_DELETE = 'socialPost.hardDelete', // Allows permanently deleting a social post. Also gates ?includeDeleted=true on list.
    SOCIAL_POST_VIEW_LOGS = 'socialPost.viewLogs', // Allows viewing per-post publish log entries on the post detail page.
    SOCIAL_HASHTAG_VIEW = 'socialHashtag.view', // Allows viewing the hashtag catalog (list + detail).
    SOCIAL_HASHTAG_MANAGE = 'socialHashtag.manage', // Allows creating, updating, deactivating, and soft-deleting hashtags; also gates hashtag promotion from draft suggestions.
    SOCIAL_HASHTAG_SET_MANAGE = 'socialHashtagSet.manage', // Allows creating, updating, and soft-deleting hashtag sets.
    SOCIAL_FOOTER_MANAGE = 'socialFooter.manage', // Allows creating, updating, and soft-deleting reusable post footer templates.
    SOCIAL_CAMPAIGN_MANAGE = 'socialCampaign.manage', // Allows creating, updating, and soft-deleting social content campaigns.
    SOCIAL_BATCH_MANAGE = 'socialBatch.manage', // Allows creating, updating, and soft-deleting social content batches / publishing sprints.
    SOCIAL_AUDIENCE_MANAGE = 'socialAudience.manage', // Allows creating, updating, and soft-deleting audience descriptors used for targeting.
    SOCIAL_PLATFORM_MANAGE = 'socialPlatform.manage', // Allows enabling/disabling platforms and updating platform-format settings (caption limits, make_channel_key, mvp_enabled).
    SOCIAL_PLATFORM_FORMAT_VIEW = 'socialPlatformFormat.view', // Allows viewing platform-format configuration rows (read-only).
    SOCIAL_ASSET_VIEW = 'socialAsset.view', // Allows viewing social media assets (Cloudinary URLs, metadata).
    SOCIAL_ASSET_MANAGE = 'socialAsset.manage', // Allows uploading, updating metadata, and soft-deleting social assets.
    SOCIAL_SETTINGS_MANAGE = 'socialSettings.manage', // Allows reading and updating social automation settings (make webhook URL, defaults, etc.); also gates the GPT action schema export endpoint.
    SOCIAL_PUBLISH_LOG_VIEW = 'socialPublishLog.view', // Allows querying the social_publish_logs table (dispatch history, failure details).
    SOCIAL_AUDIT_LOG_VIEW = 'socialAuditLog.view', // Allows querying the social_audit_log table (semantic event trail with actor + old/new values).
    SOCIAL_DISPATCH_MANAGE = 'socialDispatch.manage', // Allows manually triggering or resetting dispatch jobs and managing the Make.com integration state.

    // INTEGRATION: Third-party integration management (HOS-45 / SPEC-278)
    INTEGRATION_MERCADOLIBRE_MANAGE = 'integration.mercadolibre.manage', // Allows managing the MercadoLibre OAuth integration (authorize, refresh, revoke).

    // INTEGRATION_CLIENT: Outbound integration clients, e.g. the CRM (HOS-2780)
    INTEGRATION_CLIENT_VIEW = 'integrationClient.view', // Allows listing outbound integration clients (never their key or secret). SUPER_ADMIN and ADMIN.
    INTEGRATION_CLIENT_MANAGE = 'integrationClient.manage', // Allows creating and editing outbound integration clients and rotating their API key and signing secret. SUPER_ADMIN and ADMIN.

    // DIRECT_EMAIL: One-to-one emails composed in the admin panel (HOS-2685)
    DIRECT_EMAIL_VIEW = 'directEmail.view', // Allows viewing direct email history, previews, recipient checks, templates and the suppression list.
    DIRECT_EMAIL_SEND = 'directEmail.send', // Allows sending direct emails (test and real) and managing the suppression list.
    DIRECT_EMAIL_TEMPLATE_WRITE = 'directEmail.template.write' // Allows creating, editing and deleting direct email templates.
}
