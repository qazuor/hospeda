import { RRolePermissionModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { STATUS_ICONS } from '../utils/icons.js';
import { logger } from '../utils/logger.js';
import { summaryTracker } from '../utils/summaryTracker.js';

/**
 * Type-safe role permission assignments
 * Each role is mapped to an array of permissions it should have
 */
// Exported for the SPEC-169 role-permission audit regression test (AC-6), which asserts no
// non-staff role holds a broad view grant outside the documented allow-list.
export const ROLE_PERMISSIONS: Record<RoleEnum, PermissionEnum[]> = {
    [RoleEnum.SUPER_ADMIN]: [
        // ACCOMMODATION: All permissions
        PermissionEnum.ACCOMMODATION_CREATE,
        PermissionEnum.ACCOMMODATION_UPDATE_OWN,
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.ACCOMMODATION_DELETE_OWN,
        PermissionEnum.ACCOMMODATION_DELETE_ANY,
        PermissionEnum.ACCOMMODATION_RESTORE_OWN,
        PermissionEnum.ACCOMMODATION_RESTORE_ANY,
        PermissionEnum.ACCOMMODATION_HARD_DELETE,
        PermissionEnum.ACCOMMODATION_SOFT_DELETE_VIEW,
        PermissionEnum.ACCOMMODATION_PUBLISH,
        PermissionEnum.ACCOMMODATION_REVIEW_MODERATE,
        PermissionEnum.ACCOMMODATION_VIEW_ALL,
        PermissionEnum.ACCOMMODATION_VIEW_PRIVATE,
        PermissionEnum.ACCOMMODATION_VIEW_DRAFT,
        PermissionEnum.ACCOMMODATION_LOCATION_EXACT_VIEW,
        PermissionEnum.ACCOMMODATION_TAGS_MANAGE,
        PermissionEnum.ACCOMMODATION_FEATURES_EDIT,
        PermissionEnum.ACCOMMODATION_AMENITIES_EDIT,
        PermissionEnum.ACCOMMODATION_GALLERY_MANAGE,
        PermissionEnum.ACCOMMODATION_CONTACT_UPDATE,
        PermissionEnum.ACCOMMODATION_IA_SUGGESTIONS_VIEW,
        PermissionEnum.ACCOMMODATION_IA_CONTENT_APPROVE,
        PermissionEnum.ACCOMMODATION_SLUG_MANAGE,
        PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE, // HOS-43
        PermissionEnum.ACCOMMODATION_OCCUPANCY_VIEW, // HOS-43

        // ACCOMMODATION: Granular section permissions
        PermissionEnum.ACCOMMODATION_BASIC_INFO_EDIT,
        PermissionEnum.ACCOMMODATION_CONTACT_INFO_EDIT,
        PermissionEnum.ACCOMMODATION_LOCATION_EDIT,
        PermissionEnum.ACCOMMODATION_SERVICES_EDIT,
        PermissionEnum.ACCOMMODATION_PRICE_EDIT,
        PermissionEnum.ACCOMMODATION_SCHEDULE_EDIT,
        PermissionEnum.ACCOMMODATION_MEDIA_EDIT,
        PermissionEnum.ACCOMMODATION_FAQS_EDIT,
        PermissionEnum.ACCOMMODATION_STATES_EDIT,
        PermissionEnum.ACCOMMODATION_SEO_EDIT,
        PermissionEnum.ACCOMMODATION_ADMIN_INFO_EDIT,

        // ACCOMMODATION: Specific field permissions
        PermissionEnum.ACCOMMODATION_OWNER_CHANGE,
        PermissionEnum.ACCOMMODATION_FEATURED_TOGGLE,
        PermissionEnum.ACCOMMODATION_VERIFY,
        PermissionEnum.ACCOMMODATION_VISIBILITY_CHANGE,
        PermissionEnum.ACCOMMODATION_LIFECYCLE_CHANGE,
        PermissionEnum.ACCOMMODATION_MODERATION_CHANGE,
        PermissionEnum.LISTING_LOCATION_EXCEPTION_MANAGE,
        PermissionEnum.LISTING_MODERATE,
        PermissionEnum.LISTING_PURGE_ON_REQUEST,
        PermissionEnum.USER_CLOSE_ON_REQUEST,
        // Catalog management (amenities/features)
        PermissionEnum.AMENITY_CREATE,
        PermissionEnum.AMENITY_UPDATE,
        PermissionEnum.AMENITY_DELETE,
        PermissionEnum.AMENITY_FEATURED_TOGGLE,
        PermissionEnum.AMENITY_LIFECYCLE_CHANGE,
        PermissionEnum.FEATURE_CREATE,
        PermissionEnum.FEATURE_UPDATE,
        PermissionEnum.FEATURE_DELETE,
        PermissionEnum.FEATURE_FEATURED_TOGGLE,
        PermissionEnum.FEATURE_LIFECYCLE_CHANGE,

        // DESTINATION: All permissions
        PermissionEnum.DESTINATION_CREATE,
        PermissionEnum.DESTINATION_UPDATE,
        PermissionEnum.DESTINATION_DELETE,
        PermissionEnum.DESTINATION_RESTORE,
        PermissionEnum.DESTINATION_HARD_DELETE,
        PermissionEnum.DESTINATION_SOFT_DELETE_VIEW,
        PermissionEnum.DESTINATION_FEATURED_TOGGLE,
        PermissionEnum.DESTINATION_VISIBILITY_TOGGLE,
        PermissionEnum.DESTINATION_LIFECYCLE_CHANGE,
        PermissionEnum.DESTINATION_MODERATION_CHANGE,
        PermissionEnum.DESTINATION_REVIEW_MODERATE,
        PermissionEnum.DESTINATION_TAGS_MANAGE,
        PermissionEnum.DESTINATION_GALLERY_MANAGE,
        PermissionEnum.DESTINATION_IA_SUGGESTIONS_VIEW,
        PermissionEnum.DESTINATION_IA_CONTENT_APPROVE,
        PermissionEnum.DESTINATION_SLUG_MANAGE,
        PermissionEnum.DESTINATION_VIEW_PRIVATE,
        PermissionEnum.DESTINATION_VIEW_DRAFT,
        PermissionEnum.DESTINATION_VIEW_ALL,
        PermissionEnum.DESTINATION_ATTRACTION_MANAGE,
        PermissionEnum.ATTRACTION_LIFECYCLE_CHANGE,

        // EVENT: All permissions
        PermissionEnum.EVENT_CREATE,
        PermissionEnum.EVENT_UPDATE,
        PermissionEnum.EVENT_DELETE,
        PermissionEnum.EVENT_RESTORE,
        PermissionEnum.EVENT_HARD_DELETE,
        PermissionEnum.EVENT_SOFT_DELETE_VIEW,
        PermissionEnum.EVENT_PUBLISH_TOGGLE,
        PermissionEnum.EVENT_FEATURED_TOGGLE,
        PermissionEnum.EVENT_VISIBILITY_CHANGE,
        PermissionEnum.EVENT_LIFECYCLE_CHANGE,
        PermissionEnum.EVENT_MODERATION_CHANGE,
        PermissionEnum.EVENT_LOCATION_UPDATE,
        PermissionEnum.EVENT_ORGANIZER_MANAGE,
        // EVENT_ORGANIZER granular family (NOSPEC:event-organizer-permissions):
        // every event-organizer admin route (apps/api/src/routes/event-organizer/
        // admin/*) and the protected create route gate on these `eventOrganizer.*`
        // permissions, not on the legacy `EVENT_ORGANIZER_MANAGE`
        // (`event.organizer.manage`) above. The granular family was orphaned —
        // granted to no role at all — until this fix, so nobody (not even
        // SUPER_ADMIN) could create/list/update/delete an event organizer through
        // the API. EVENT_ORGANIZER_MANAGE is kept as-is for backward
        // compatibility; do not remove it.
        PermissionEnum.EVENT_ORGANIZER_CREATE,
        PermissionEnum.EVENT_ORGANIZER_VIEW,
        PermissionEnum.EVENT_ORGANIZER_UPDATE,
        PermissionEnum.EVENT_ORGANIZER_DELETE,
        PermissionEnum.EVENT_ORGANIZER_RESTORE,
        PermissionEnum.EVENT_ORGANIZER_HARD_DELETE,
        PermissionEnum.EVENT_SLUG_MANAGE,
        PermissionEnum.EVENT_COMMENT_CREATE,
        PermissionEnum.EVENT_COMMENT_VIEW,
        PermissionEnum.EVENT_COMMENT_MODERATE,
        PermissionEnum.EVENT_VIEW_PRIVATE,
        PermissionEnum.EVENT_VIEW_DRAFT,
        PermissionEnum.EVENT_VIEW_ALL,
        PermissionEnum.EVENT_LOCATION_MANAGE,
        PermissionEnum.EVENT_LOCATION_LIFECYCLE_CHANGE,
        PermissionEnum.EVENT_ORGANIZER_LIFECYCLE_CHANGE,

        // POST: All permissions
        PermissionEnum.POST_CREATE,
        PermissionEnum.POST_UPDATE,
        PermissionEnum.POST_DELETE,
        PermissionEnum.POST_RESTORE,
        PermissionEnum.POST_HARD_DELETE,
        PermissionEnum.POST_SOFT_DELETE_VIEW,
        PermissionEnum.POST_PUBLISH_TOGGLE,
        PermissionEnum.POST_SPONSOR_MANAGE,
        PermissionEnum.POST_SPONSOR_LIFECYCLE_CHANGE,
        PermissionEnum.POST_TAGS_MANAGE,
        PermissionEnum.POST_FEATURED_TOGGLE,
        PermissionEnum.POST_VISIBILITY_CHANGE,
        PermissionEnum.POST_LIFECYCLE_CHANGE,
        PermissionEnum.POST_MODERATION_CHANGE,
        PermissionEnum.POST_SLUG_MANAGE,
        PermissionEnum.POST_COMMENT_CREATE,
        PermissionEnum.POST_COMMENT_VIEW,
        PermissionEnum.POST_COMMENT_MODERATE,
        PermissionEnum.POST_VIEW_PRIVATE,
        PermissionEnum.POST_VIEW_DRAFT,
        PermissionEnum.POST_VIEW_ALL,

        // USER: All permissions
        PermissionEnum.USER_READ_ALL,
        PermissionEnum.USER_CREATE,
        PermissionEnum.USER_UPDATE_ROLES,
        PermissionEnum.USER_VISIBILITY_CHANGE,
        PermissionEnum.USER_LIFECYCLE_CHANGE,
        PermissionEnum.USER_DELETE,
        PermissionEnum.USER_BOOKMARK_MANAGE,
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_BLOCK,
        // HOS-2766 (D-10): ban or unban an account that can block users itself —
        // SUPER_ADMIN-only, NOT granted to ADMIN. Live envs get it from data-migration 0216.
        PermissionEnum.USER_BLOCK_PRIVILEGED,
        // HOS-354: entering customer accounts from the web. SUPER_ADMIN-only by role
        // grant; ACT_AS and ACT_AS_CREATE can be assigned to any user by hand.
        // Live envs get the three from data-migration 0254.
        PermissionEnum.ACCOUNT_ACT_AS,
        PermissionEnum.ACCOUNT_ACT_AS_CREATE,
        PermissionEnum.ACCOUNT_ACT_AS_MANAGE,
        // HOS-3250: commercial proposals. SUPER_ADMIN-only by role grant and
        // assignable to others. Live envs get it from data-migration 0257.
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        // HOS-2211: commercial agreements. SUPER_ADMIN-only by role grant and
        // assignable to others. Live envs get it from data-migration 0258.
        PermissionEnum.BILLING_MANAGE_AGREEMENTS,
        PermissionEnum.USER_RESTORE,
        PermissionEnum.USER_HARD_DELETE,
        PermissionEnum.USER_SOFT_DELETE_VIEW,
        PermissionEnum.USER_ACTIVITY_LOG_VIEW,
        PermissionEnum.USER_PASSWORD_RESET,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,
        PermissionEnum.USER_BOOKMARK_VIEW_ANY,

        // USER_BOOKMARK: Full management including hard delete
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,
        PermissionEnum.USER_BOOKMARK_HARD_DELETE,

        // USER_BOOKMARK_COLLECTION: Full management including view any
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW_ANY,

        // PUBLIC USER ACTIONS: All permissions
        PermissionEnum.ACCOMMODATION_REVIEW_CREATE,
        PermissionEnum.VENUE_REVIEW_CREATE,
        PermissionEnum.EXPERIENCE_REVIEW_CREATE,
        PermissionEnum.ACCOMMODATION_REVIEW_UPDATE,
        PermissionEnum.DESTINATION_REVIEW_CREATE,
        PermissionEnum.DESTINATION_REVIEW_UPDATE,

        PermissionEnum.HOST_CONTACT_VIEW,
        PermissionEnum.HOST_MESSAGE_SEND,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // SYSTEM: All permissions
        PermissionEnum.AUDIT_LOG_VIEW,
        PermissionEnum.SECURITY_LOG_VIEW,
        PermissionEnum.SYSTEM_MAINTENANCE_MODE,
        PermissionEnum.TRANSLATIONS_MANAGE,
        PermissionEnum.MULTILANGUAGE_CONTENT_EDIT,
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.DASHBOARD_FULL_VIEW,
        PermissionEnum.SETTINGS_MANAGE,

        // QR CODES (HOS-981): granted to exactly the roles that already hold
        // SETTINGS_MANAGE, which is what the routes used to be gated on. The
        // point of the split is that this set can now be delegated on its own —
        // nobody gains or loses access on the day it ships.
        PermissionEnum.QR_CODE_VIEW,
        PermissionEnum.QR_CODE_CREATE,
        PermissionEnum.QR_CODE_UPDATE,
        PermissionEnum.QR_CODE_DELETE,

        PermissionEnum.STATS_VIEW,
        PermissionEnum.NOTIFICATION_SEND,
        PermissionEnum.NOTIFICATION_CONFIGURE,
        // EMAIL PREVIEWER (HOS-2519 OQ-3): read-only, fictional sample data.
        PermissionEnum.NOTIFICATION_TEMPLATE_PREVIEW,

        // NEWSLETTER: All permissions (SPEC-101)
        PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW,
        PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE,
        PermissionEnum.NEWSLETTER_CAMPAIGN_SEND,
        PermissionEnum.NEWSLETTER_SCHEDULE_VIEW,
        PermissionEnum.NEWSLETTER_SCHEDULE_WRITE,
        PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE,
        PermissionEnum.NEWSLETTER_SUBSCRIBER_VIEW,

        // DIRECT EMAIL: one-to-one admin emails (HOS-2685). SUPER_ADMIN and ADMIN only.
        PermissionEnum.DIRECT_EMAIL_VIEW,
        PermissionEnum.DIRECT_EMAIL_SEND,
        PermissionEnum.DIRECT_EMAIL_TEMPLATE_WRITE,

        // INTEGRATION CLIENTS: outbound integrations such as the CRM (HOS-2780).
        // SUPER_ADMIN and ADMIN only. Live envs get them from data-migration 0203.
        PermissionEnum.INTEGRATION_CLIENT_VIEW,
        PermissionEnum.INTEGRATION_CLIENT_MANAGE,

        PermissionEnum.SEO_MANAGE,

        // ACCESS: All permissions
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.ACCESS_API_PUBLIC,
        PermissionEnum.ACCESS_PERMISSIONS_MANAGE,

        // PERMISSION: granular per-user permission management (SPEC-170).
        // Seeded explicitly to SUPER_ADMIN so the panel's gate (canViewPermissions /
        // canAssignPermissions / canRevokePermissions) is satisfied by a real grant
        // rather than relying on the all-permissions short-circuit. SUPER_ADMIN-only
        // by design — managing per-user overrides is a self-escalation-risk operation.
        PermissionEnum.PERMISSION_VIEW,
        PermissionEnum.PERMISSION_ASSIGN,
        PermissionEnum.PERMISSION_REVOKE,

        // LOGGING & ERROR TRACKING: All permissions
        PermissionEnum.LOGS_VIEW_ALL,
        PermissionEnum.ERRORS_VIEW,
        PermissionEnum.ANALYTICS_VIEW,
        // HOS-2347: the web session recording switch (Umami replays + heatmaps) — SUPER_ADMIN-only.
        PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE,
        // HOS-3216: the web analytics tracking mode switch (consent | all) — SUPER_ADMIN-only.
        PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE,

        // DEBUG & DEPLOY: All permissions
        PermissionEnum.DEBUG_TOOLS_ACCESS,
        PermissionEnum.ENTITIES_BULK_IMPORT,
        PermissionEnum.ENTITIES_BULK_EXPORT,

        // UI / CUSTOMIZATION: All permissions
        PermissionEnum.THEME_EDIT,
        PermissionEnum.HOMEPAGE_LAYOUT_CONFIGURE,

        // TAG: All granular permissions per SPEC-086 (D-017)
        PermissionEnum.TAG_INTERNAL_UPDATE,
        PermissionEnum.TAG_INTERNAL_DELETE,
        PermissionEnum.TAG_INTERNAL_VIEW,
        PermissionEnum.TAG_INTERNAL_ASSIGN,
        PermissionEnum.TAG_SYSTEM_CREATE,
        PermissionEnum.TAG_SYSTEM_UPDATE,
        PermissionEnum.TAG_SYSTEM_DELETE,
        PermissionEnum.TAG_SYSTEM_VIEW,
        PermissionEnum.TAG_USER_CREATE,
        PermissionEnum.TAG_USER_UPDATE_OWN,
        PermissionEnum.TAG_USER_DELETE_OWN,
        PermissionEnum.TAG_USER_VIEW_OWN,
        PermissionEnum.TAG_USER_DELETE_ANY,
        PermissionEnum.TAG_VIEW_ALL_USER_TAGS,
        PermissionEnum.TAG_VIEW_ALL_ASSIGNMENTS,
        PermissionEnum.TAG_ASSIGN_VIEW,
        PermissionEnum.TAG_ASSIGN_ADD,
        PermissionEnum.TAG_ASSIGN_REMOVE,

        // POST_TAG: SEO blog taxonomy permissions (SPEC-086)
        PermissionEnum.POST_TAG_VIEW,
        PermissionEnum.POST_TAG_CREATE,
        PermissionEnum.POST_TAG_UPDATE,
        PermissionEnum.POST_TAG_DELETE,
        PermissionEnum.POST_TAG_ASSIGN,

        // METRICS: All permissions
        PermissionEnum.METRICS_RESET,

        // POST Sponsorship management
        PermissionEnum.POST_SPONSORSHIP_MANAGE,

        // SPONSORSHIP: All granular ownership-scoped permissions
        PermissionEnum.SPONSORSHIP_VIEW_ANY,
        PermissionEnum.SPONSORSHIP_VIEW_OWN,
        PermissionEnum.SPONSORSHIP_UPDATE_ANY,
        PermissionEnum.SPONSORSHIP_UPDATE_OWN,
        PermissionEnum.SPONSORSHIP_SOFT_DELETE_ANY,
        PermissionEnum.SPONSORSHIP_SOFT_DELETE_OWN,
        PermissionEnum.SPONSORSHIP_HARD_DELETE_ANY,
        PermissionEnum.SPONSORSHIP_HARD_DELETE_OWN,
        PermissionEnum.SPONSORSHIP_RESTORE_ANY,
        PermissionEnum.SPONSORSHIP_RESTORE_OWN,
        PermissionEnum.SPONSORSHIP_UPDATE_VISIBILITY_ANY,
        PermissionEnum.SPONSORSHIP_UPDATE_VISIBILITY_OWN,

        // OWNER_PROMOTION: All granular ownership-scoped permissions
        PermissionEnum.OWNER_PROMOTION_VIEW_ANY,
        PermissionEnum.OWNER_PROMOTION_VIEW_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_ANY,
        PermissionEnum.OWNER_PROMOTION_UPDATE_OWN,
        PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_ANY,
        PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN,
        PermissionEnum.OWNER_PROMOTION_HARD_DELETE_ANY,
        PermissionEnum.OWNER_PROMOTION_HARD_DELETE_OWN,
        PermissionEnum.OWNER_PROMOTION_RESTORE_ANY,
        PermissionEnum.OWNER_PROMOTION_RESTORE_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_ANY,
        PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_OWN,

        // REVALIDATION: All permissions
        PermissionEnum.REVALIDATION_TRIGGER,
        PermissionEnum.REVALIDATION_CONFIG_VIEW,
        PermissionEnum.REVALIDATION_CONFIG_EDIT,
        PermissionEnum.REVALIDATION_LOG_VIEW,

        // MEDIA: Cross-entity media management
        PermissionEnum.MEDIA_UPLOAD,
        PermissionEnum.MEDIA_DELETE,

        // CONVERSATION: All permissions
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_VIEW_ANY,
        PermissionEnum.CONVERSATION_VIEW_ALL,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_REPLY_ANY,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_ANY,
        PermissionEnum.CONVERSATION_BLOCK_OWN,
        PermissionEnum.CONVERSATION_BLOCK_ANY,
        PermissionEnum.CONVERSATION_DELETE_ANY,

        // PLATFORM SETTINGS V1 (SPEC-156): full set — SUPER_ADMIN owns every gate.
        PermissionEnum.SETTINGS_GENERAL_VIEW,
        PermissionEnum.SETTINGS_GENERAL_WRITE,
        PermissionEnum.MAINTENANCE_MODE_WRITE,
        PermissionEnum.BILLING_SETTINGS_VIEW,
        PermissionEnum.BILLING_SETTINGS_WRITE,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        // HOS-1540: action 14 (settle a charge or refund that happened outside our flow) — SUPER_ADMIN-only.
        PermissionEnum.BILLING_SETTLE_EXTERNAL,
        // HOS-1551: action 13 (confirm a refund, RF2) — SUPER_ADMIN-only.
        PermissionEnum.BILLING_REFUND,
        // HOS-1512: authorize the provider watch battery's monthly run and accept a changed shape — SUPER_ADMIN-only.
        PermissionEnum.BILLING_PROVIDER_WATCH_MANAGE,
        // HOS-1541: actions 3 and 4 (register a manual payment / confirm it was not paid) — SUPER_ADMIN-only.
        PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
        PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID,
        // HOS-1543: action 8 (cancel a subscription; with the revocation motive it runs S36) — SUPER_ADMIN-only.
        PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        // HOS-1697: action 7 (lift a reconciliation mark, S15) — SUPER_ADMIN-only.
        PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK,
        // AC:V7:17 ACC:6 configures a Partner's manual billing; SUPER_ADMIN-only.
        PermissionEnum.PARTNER_CONFIGURE_BILLING,
        // SUPER_ADMIN-only (V5.6).
        PermissionEnum.USER_MANAGE_SUPER_ADMIN_ROLE,
        PermissionEnum.BILLING_GRANT_COMPLIMENTARY,
        PermissionEnum.BILLING_MANAGE_PROMO_CODES,
        PermissionEnum.BILLING_SET_CYCLE_PRICE,
        PermissionEnum.BILLING_PUBLISH_ADDON_VERSION,
        PermissionEnum.BILLING_MIGRATE_PLAN,
        PermissionEnum.BILLING_PAUSE_SUBSCRIPTION,
        PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN,
        // HOS-3059: referral program admin (list, void, program values) — SUPER_ADMIN-only.
        PermissionEnum.BILLING_MANAGE_REFERRALS,
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF,

        // AI (SPEC-173): credential vault + settings management — SUPER_ADMIN-only.
        PermissionEnum.AI_SETTINGS_MANAGE,
        // HOS-2075: read the listing AI chat conversations (anonymised, redacted) — SUPER_ADMIN-only.
        PermissionEnum.AI_CONVERSATION_VIEW_ANY,
        // HOS-2349 (D-15): the admin log of every assistant (MCP) tool call — SUPER_ADMIN-only,
        // NOT granted to ADMIN. Live envs get it from data-migration 0183.
        PermissionEnum.MCP_ACTIVITY_VIEW,
        // HOS-2939 (D-4): revoke or reject WhatsApp link review requests — SUPER_ADMIN-only
        // for now, NOT granted to ADMIN. Live envs get it from data-migration 0211.
        PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE,

        // MODERATION: Content auto-moderation management (SPEC-195)
        PermissionEnum.MODERATION_TERM_VIEW,
        PermissionEnum.MODERATION_TERM_CREATE,
        PermissionEnum.MODERATION_TERM_UPDATE,
        PermissionEnum.MODERATION_TERM_DELETE,
        PermissionEnum.MODERATION_TERM_RESTORE,
        PermissionEnum.MODERATION_TERM_HARD_DELETE,
        PermissionEnum.MODERATION_THRESHOLD_VIEW,
        PermissionEnum.MODERATION_THRESHOLD_UPDATE,
        PermissionEnum.MODERATION_THRESHOLD_RESTORE,
        PermissionEnum.MODERATION_THRESHOLD_HARD_DELETE,

        // HOS-1077: per-vertical staff permissions for venue and experiences.
        PermissionEnum.VENUE_CREATE,
        PermissionEnum.VENUE_VIEW_ALL,
        PermissionEnum.VENUE_EDIT_ALL,
        PermissionEnum.VENUE_DELETE,
        PermissionEnum.VENUE_MODERATE_REVIEW,
        PermissionEnum.VENUE_MODERATION_CHANGE,
        PermissionEnum.VENUE_VERIFY, // HOS-3048
        PermissionEnum.EXPERIENCE_CREATE,
        PermissionEnum.EXPERIENCE_VIEW_ALL,
        PermissionEnum.EXPERIENCE_EDIT_ALL,
        PermissionEnum.EXPERIENCE_DELETE,
        PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        PermissionEnum.EXPERIENCE_MODERATION_CHANGE,
        PermissionEnum.EXPERIENCE_VERIFY, // HOS-3048

        // PARTNER: Partner directory billing + admin management (SPEC-271).
        PermissionEnum.PARTNER_VIEW_ALL,
        PermissionEnum.PARTNER_MANAGE,
        PermissionEnum.PARTNER_RESOLVE_APPLICATION,
        PermissionEnum.PARTNER_EMPTY_PRESENCE,

        // PARTNER_TYPE (HOS-2336): admin-managed partner type catalog.
        // Staff-only; the public catalog read needs no permission.
        PermissionEnum.PARTNER_TYPE_VIEW,
        PermissionEnum.PARTNER_TYPE_CREATE,
        PermissionEnum.PARTNER_TYPE_UPDATE,
        PermissionEnum.PARTNER_TYPE_DELETE,
        PermissionEnum.PARTNER_TYPE_RESTORE,

        // ALLIANCE_LEAD: Alliance leads admin inbox — partner/sponsor/editor/service_provider (HOS-277).
        PermissionEnum.ALLIANCE_LEAD_VIEW_ALL,
        PermissionEnum.ALLIANCE_LEAD_MANAGE,

        // HOST_TRADE: Admin-curated host trades directory (SPEC-241) — full CRUD.
        PermissionEnum.HOST_TRADE_VIEW,
        PermissionEnum.HOST_TRADE_VIEW_ALL,
        PermissionEnum.HOST_TRADE_CREATE,
        PermissionEnum.HOST_TRADE_UPDATE,
        PermissionEnum.HOST_TRADE_DELETE,
        PermissionEnum.HOST_TRADE_RESTORE,
        PermissionEnum.HOST_TRADE_HARD_DELETE,

        // HOST_TRADE usage + reviews (HOS-376). Staff-only: reading the
        // moderation queue, deciding on it, and lifting a provider's
        // declaration suspension are all separate authorities.
        PermissionEnum.HOST_TRADE_REVIEW_CREATE,
        PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL,
        PermissionEnum.HOST_TRADE_REVIEW_MODERATE,
        PermissionEnum.HOST_TRADE_USAGE_VIEW_ALL,
        PermissionEnum.HOST_TRADE_USAGE_MANAGE,

        // HOST_TRADE_CATEGORY (HOS-919): admin-managed provider trade category
        // catalog. Staff-only, mirroring who writes HOST_TRADE today; the
        // public catalog read needs no permission.
        PermissionEnum.HOST_TRADE_CATEGORY_VIEW,
        PermissionEnum.HOST_TRADE_CATEGORY_CREATE,
        PermissionEnum.HOST_TRADE_CATEGORY_UPDATE,
        PermissionEnum.HOST_TRADE_CATEGORY_DELETE,
        PermissionEnum.HOST_TRADE_CATEGORY_RESTORE,

        // SOCIAL: Social media publish pipeline (SPEC-254) — full access.
        PermissionEnum.SOCIAL_POST_VIEW,
        PermissionEnum.SOCIAL_POST_CREATE,
        PermissionEnum.SOCIAL_POST_UPDATE,
        PermissionEnum.SOCIAL_POST_APPROVE,
        PermissionEnum.SOCIAL_POST_SCHEDULE,
        PermissionEnum.SOCIAL_POST_PAUSE,
        PermissionEnum.SOCIAL_POST_ARCHIVE,
        PermissionEnum.SOCIAL_POST_HARD_DELETE,
        PermissionEnum.SOCIAL_POST_VIEW_LOGS,
        PermissionEnum.SOCIAL_HASHTAG_VIEW,
        PermissionEnum.SOCIAL_HASHTAG_MANAGE,
        PermissionEnum.SOCIAL_HASHTAG_SET_MANAGE,
        PermissionEnum.SOCIAL_FOOTER_MANAGE,
        PermissionEnum.SOCIAL_CAMPAIGN_MANAGE,
        PermissionEnum.SOCIAL_BATCH_MANAGE,
        PermissionEnum.SOCIAL_AUDIENCE_MANAGE,
        PermissionEnum.SOCIAL_PLATFORM_MANAGE,
        PermissionEnum.SOCIAL_PLATFORM_FORMAT_VIEW,
        PermissionEnum.SOCIAL_ASSET_VIEW,
        PermissionEnum.SOCIAL_ASSET_MANAGE,
        PermissionEnum.SOCIAL_SETTINGS_MANAGE,
        PermissionEnum.SOCIAL_PUBLISH_LOG_VIEW,
        PermissionEnum.SOCIAL_AUDIT_LOG_VIEW,
        PermissionEnum.SOCIAL_DISPATCH_MANAGE,

        // FEATURE FLAGS: Kill switch + dark launch management (SPEC-276) — SUPER_ADMIN-only.
        PermissionEnum.FEATURE_FLAG_MANAGE
    ],

    [RoleEnum.ADMIN]: [
        // ACCOMMODATION: Most permissions (no hard delete)
        PermissionEnum.ACCOMMODATION_CREATE,
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.ACCOMMODATION_DELETE_ANY,
        PermissionEnum.ACCOMMODATION_RESTORE_ANY,
        PermissionEnum.ACCOMMODATION_SOFT_DELETE_VIEW,
        PermissionEnum.ACCOMMODATION_PUBLISH,
        PermissionEnum.ACCOMMODATION_REVIEW_MODERATE,
        PermissionEnum.ACCOMMODATION_VIEW_ALL,
        PermissionEnum.ACCOMMODATION_VIEW_PRIVATE,
        PermissionEnum.ACCOMMODATION_VIEW_DRAFT,
        PermissionEnum.ACCOMMODATION_LOCATION_EXACT_VIEW,
        PermissionEnum.ACCOMMODATION_TAGS_MANAGE,
        PermissionEnum.ACCOMMODATION_FEATURES_EDIT,
        PermissionEnum.ACCOMMODATION_AMENITIES_EDIT,
        PermissionEnum.ACCOMMODATION_GALLERY_MANAGE,
        PermissionEnum.ACCOMMODATION_CONTACT_UPDATE,
        PermissionEnum.ACCOMMODATION_IA_SUGGESTIONS_VIEW,
        PermissionEnum.ACCOMMODATION_IA_CONTENT_APPROVE,
        PermissionEnum.ACCOMMODATION_SLUG_MANAGE,
        PermissionEnum.ACCOMMODATION_OCCUPANCY_VIEW, // HOS-43

        // ACCOMMODATION: Granular section permissions
        PermissionEnum.ACCOMMODATION_BASIC_INFO_EDIT,
        PermissionEnum.ACCOMMODATION_CONTACT_INFO_EDIT,
        PermissionEnum.ACCOMMODATION_LOCATION_EDIT,
        PermissionEnum.ACCOMMODATION_SERVICES_EDIT,
        PermissionEnum.ACCOMMODATION_PRICE_EDIT,
        PermissionEnum.ACCOMMODATION_SCHEDULE_EDIT,
        PermissionEnum.ACCOMMODATION_MEDIA_EDIT,
        PermissionEnum.ACCOMMODATION_FAQS_EDIT,
        PermissionEnum.ACCOMMODATION_STATES_EDIT,
        PermissionEnum.ACCOMMODATION_SEO_EDIT,
        PermissionEnum.ACCOMMODATION_ADMIN_INFO_EDIT,

        // ACCOMMODATION: Specific field permissions
        PermissionEnum.ACCOMMODATION_OWNER_CHANGE,
        PermissionEnum.ACCOMMODATION_FEATURED_TOGGLE,
        PermissionEnum.ACCOMMODATION_VERIFY,
        PermissionEnum.ACCOMMODATION_VISIBILITY_CHANGE,
        PermissionEnum.ACCOMMODATION_LIFECYCLE_CHANGE,
        PermissionEnum.ACCOMMODATION_MODERATION_CHANGE,
        PermissionEnum.LISTING_LOCATION_EXCEPTION_MANAGE,
        PermissionEnum.LISTING_MODERATE,
        PermissionEnum.LISTING_PURGE_ON_REQUEST,
        PermissionEnum.USER_CLOSE_ON_REQUEST,
        // Catalog management (amenities/features)
        PermissionEnum.AMENITY_CREATE,
        PermissionEnum.AMENITY_UPDATE,
        PermissionEnum.AMENITY_DELETE,
        PermissionEnum.AMENITY_FEATURED_TOGGLE,
        PermissionEnum.AMENITY_LIFECYCLE_CHANGE,
        PermissionEnum.FEATURE_CREATE,
        PermissionEnum.FEATURE_UPDATE,
        PermissionEnum.FEATURE_DELETE,
        PermissionEnum.FEATURE_FEATURED_TOGGLE,
        PermissionEnum.FEATURE_LIFECYCLE_CHANGE,

        // DESTINATION: Most permissions (no hard delete)
        PermissionEnum.DESTINATION_CREATE,
        PermissionEnum.DESTINATION_UPDATE,
        PermissionEnum.DESTINATION_DELETE,
        PermissionEnum.DESTINATION_RESTORE,
        PermissionEnum.DESTINATION_SOFT_DELETE_VIEW,
        PermissionEnum.DESTINATION_FEATURED_TOGGLE,
        PermissionEnum.DESTINATION_VISIBILITY_TOGGLE,
        PermissionEnum.DESTINATION_LIFECYCLE_CHANGE,
        PermissionEnum.DESTINATION_MODERATION_CHANGE,
        PermissionEnum.DESTINATION_REVIEW_MODERATE,
        PermissionEnum.DESTINATION_TAGS_MANAGE,
        PermissionEnum.DESTINATION_GALLERY_MANAGE,
        PermissionEnum.DESTINATION_IA_SUGGESTIONS_VIEW,
        PermissionEnum.DESTINATION_IA_CONTENT_APPROVE,
        PermissionEnum.DESTINATION_SLUG_MANAGE,
        PermissionEnum.DESTINATION_VIEW_PRIVATE,
        PermissionEnum.DESTINATION_VIEW_DRAFT,
        PermissionEnum.DESTINATION_VIEW_ALL,
        PermissionEnum.DESTINATION_ATTRACTION_MANAGE,
        PermissionEnum.ATTRACTION_LIFECYCLE_CHANGE,

        // EVENT: Most permissions (no hard delete)
        PermissionEnum.EVENT_CREATE,
        PermissionEnum.EVENT_UPDATE,
        PermissionEnum.EVENT_DELETE,
        PermissionEnum.EVENT_RESTORE,
        PermissionEnum.EVENT_SOFT_DELETE_VIEW,
        PermissionEnum.EVENT_PUBLISH_TOGGLE,
        PermissionEnum.EVENT_FEATURED_TOGGLE,
        PermissionEnum.EVENT_VISIBILITY_CHANGE,
        PermissionEnum.EVENT_LIFECYCLE_CHANGE,
        PermissionEnum.EVENT_MODERATION_CHANGE,
        PermissionEnum.EVENT_LOCATION_UPDATE,
        PermissionEnum.EVENT_ORGANIZER_MANAGE,
        // EVENT_ORGANIZER granular family (NOSPEC:event-organizer-permissions):
        // see the identical comment on the SUPER_ADMIN block above — the routes
        // gate on `eventOrganizer.*`, this family was orphaned (granted to no
        // role) until this fix, and EVENT_ORGANIZER_MANAGE stays as legacy.
        PermissionEnum.EVENT_ORGANIZER_CREATE,
        PermissionEnum.EVENT_ORGANIZER_VIEW,
        PermissionEnum.EVENT_ORGANIZER_UPDATE,
        PermissionEnum.EVENT_ORGANIZER_DELETE,
        PermissionEnum.EVENT_ORGANIZER_RESTORE,
        PermissionEnum.EVENT_ORGANIZER_HARD_DELETE,
        PermissionEnum.EVENT_SLUG_MANAGE,
        PermissionEnum.EVENT_COMMENT_CREATE,
        PermissionEnum.EVENT_COMMENT_VIEW,
        PermissionEnum.EVENT_COMMENT_MODERATE,
        PermissionEnum.EVENT_VIEW_PRIVATE,
        PermissionEnum.EVENT_VIEW_DRAFT,
        PermissionEnum.EVENT_VIEW_ALL,
        PermissionEnum.EVENT_LOCATION_MANAGE,
        PermissionEnum.EVENT_LOCATION_LIFECYCLE_CHANGE,
        PermissionEnum.EVENT_ORGANIZER_LIFECYCLE_CHANGE,

        // POST: Most permissions (no hard delete)
        PermissionEnum.POST_CREATE,
        PermissionEnum.POST_UPDATE,
        PermissionEnum.POST_DELETE,
        PermissionEnum.POST_RESTORE,
        PermissionEnum.POST_SOFT_DELETE_VIEW,
        PermissionEnum.POST_PUBLISH_TOGGLE,
        PermissionEnum.POST_SPONSOR_MANAGE,
        PermissionEnum.POST_SPONSOR_LIFECYCLE_CHANGE,
        PermissionEnum.POST_TAGS_MANAGE,
        PermissionEnum.POST_FEATURED_TOGGLE,
        PermissionEnum.POST_VISIBILITY_CHANGE,
        PermissionEnum.POST_LIFECYCLE_CHANGE,
        PermissionEnum.POST_MODERATION_CHANGE,
        PermissionEnum.POST_SLUG_MANAGE,
        PermissionEnum.POST_COMMENT_CREATE,
        PermissionEnum.POST_COMMENT_VIEW,
        PermissionEnum.POST_COMMENT_MODERATE,
        PermissionEnum.POST_VIEW_PRIVATE,
        PermissionEnum.POST_VIEW_DRAFT,
        PermissionEnum.POST_VIEW_ALL,

        // USER: Most permissions (no hard delete)
        PermissionEnum.USER_READ_ALL,
        PermissionEnum.USER_CREATE,
        PermissionEnum.USER_UPDATE_ROLES,
        PermissionEnum.USER_VISIBILITY_CHANGE,
        PermissionEnum.USER_LIFECYCLE_CHANGE,
        PermissionEnum.USER_DELETE,
        PermissionEnum.USER_BOOKMARK_MANAGE,
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_BLOCK,
        PermissionEnum.USER_RESTORE,
        PermissionEnum.USER_SOFT_DELETE_VIEW,
        PermissionEnum.USER_ACTIVITY_LOG_VIEW,
        PermissionEnum.USER_PASSWORD_RESET,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,
        PermissionEnum.USER_BOOKMARK_VIEW_ANY,

        // USER_BOOKMARK: Full management (own + any, no hard delete)
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,

        // USER_BOOKMARK_COLLECTION: Full management including view any
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW_ANY,

        // PUBLIC USER ACTIONS: All permissions
        PermissionEnum.ACCOMMODATION_REVIEW_CREATE,
        PermissionEnum.VENUE_REVIEW_CREATE,
        PermissionEnum.EXPERIENCE_REVIEW_CREATE,
        PermissionEnum.ACCOMMODATION_REVIEW_UPDATE,
        PermissionEnum.DESTINATION_REVIEW_CREATE,
        PermissionEnum.DESTINATION_REVIEW_UPDATE,

        PermissionEnum.HOST_CONTACT_VIEW,
        PermissionEnum.HOST_MESSAGE_SEND,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // SYSTEM: Most permissions (no maintenance mode)
        // NOTE: AUDIT_LOG_VIEW / SECURITY_LOG_VIEW are SUPER_ADMIN-only (SPEC-162)
        // and are intentionally NOT granted to ADMIN.
        PermissionEnum.TRANSLATIONS_MANAGE,
        PermissionEnum.MULTILANGUAGE_CONTENT_EDIT,
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.DASHBOARD_FULL_VIEW,
        PermissionEnum.SETTINGS_MANAGE,

        // QR CODES (HOS-981): granted to exactly the roles that already hold
        // SETTINGS_MANAGE, which is what the routes used to be gated on. The
        // point of the split is that this set can now be delegated on its own —
        // nobody gains or loses access on the day it ships.
        PermissionEnum.QR_CODE_VIEW,
        PermissionEnum.QR_CODE_CREATE,
        PermissionEnum.QR_CODE_UPDATE,
        PermissionEnum.QR_CODE_DELETE,

        PermissionEnum.STATS_VIEW,
        PermissionEnum.NOTIFICATION_SEND,
        PermissionEnum.NOTIFICATION_CONFIGURE,
        // EMAIL PREVIEWER (HOS-2519 OQ-3): read-only, fictional sample data.
        PermissionEnum.NOTIFICATION_TEMPLATE_PREVIEW,

        // NEWSLETTER: All permissions (SPEC-101)
        PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW,
        PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE,
        PermissionEnum.NEWSLETTER_CAMPAIGN_SEND,
        PermissionEnum.NEWSLETTER_SCHEDULE_VIEW,
        PermissionEnum.NEWSLETTER_SCHEDULE_WRITE,
        PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE,
        PermissionEnum.NEWSLETTER_SUBSCRIBER_VIEW,

        // DIRECT EMAIL: one-to-one admin emails (HOS-2685). SUPER_ADMIN and ADMIN only.
        PermissionEnum.DIRECT_EMAIL_VIEW,
        PermissionEnum.DIRECT_EMAIL_SEND,
        PermissionEnum.DIRECT_EMAIL_TEMPLATE_WRITE,

        // INTEGRATION CLIENTS: outbound integrations such as the CRM (HOS-2780).
        // SUPER_ADMIN and ADMIN only. Live envs get them from data-migration 0203.
        PermissionEnum.INTEGRATION_CLIENT_VIEW,
        PermissionEnum.INTEGRATION_CLIENT_MANAGE,

        PermissionEnum.SEO_MANAGE,

        // ACCESS: All permissions
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.ACCESS_API_PUBLIC,

        // LOGGING & ERROR TRACKING: All permissions
        PermissionEnum.LOGS_VIEW_ALL,
        PermissionEnum.ERRORS_VIEW,
        PermissionEnum.ANALYTICS_VIEW,

        // DEBUG & DEPLOY: Bulk operations only
        PermissionEnum.ENTITIES_BULK_IMPORT,
        PermissionEnum.ENTITIES_BULK_EXPORT,

        // UI / CUSTOMIZATION: All permissions
        PermissionEnum.THEME_EDIT,
        PermissionEnum.HOMEPAGE_LAYOUT_CONFIGURE,

        // TAG: Granular permissions per SPEC-086 (D-017) — admin manages SYSTEM/INTERNAL,
        // moderates user tags but cannot hard-delete arbitrary user tags by default.
        PermissionEnum.TAG_INTERNAL_UPDATE,
        PermissionEnum.TAG_INTERNAL_DELETE,
        PermissionEnum.TAG_INTERNAL_VIEW,
        PermissionEnum.TAG_INTERNAL_ASSIGN,
        PermissionEnum.TAG_SYSTEM_CREATE,
        PermissionEnum.TAG_SYSTEM_UPDATE,
        PermissionEnum.TAG_SYSTEM_DELETE,
        PermissionEnum.TAG_SYSTEM_VIEW,
        PermissionEnum.TAG_VIEW_ALL_USER_TAGS,
        PermissionEnum.TAG_VIEW_ALL_ASSIGNMENTS,
        PermissionEnum.TAG_ASSIGN_VIEW,
        PermissionEnum.TAG_ASSIGN_ADD,
        PermissionEnum.TAG_ASSIGN_REMOVE,

        // POST_TAG: SEO blog taxonomy permissions (SPEC-086)
        PermissionEnum.POST_TAG_VIEW,
        PermissionEnum.POST_TAG_CREATE,
        PermissionEnum.POST_TAG_UPDATE,
        PermissionEnum.POST_TAG_DELETE,
        PermissionEnum.POST_TAG_ASSIGN,

        // METRICS: All permissions
        PermissionEnum.METRICS_RESET,

        // SPEC-164: POST_SPONSORSHIP_MANAGE, all SPONSORSHIP _ANY and all OWNER_PROMOTION _ANY
        // have been revoked from ADMIN. These are now SUPER_ADMIN-only. (The old billing
        // admin family revoked alongside them was retired entirely by HOS-1419.)

        // REVALIDATION: All permissions
        PermissionEnum.REVALIDATION_TRIGGER,
        PermissionEnum.REVALIDATION_CONFIG_VIEW,
        PermissionEnum.REVALIDATION_CONFIG_EDIT,
        PermissionEnum.REVALIDATION_LOG_VIEW,

        // MEDIA: Cross-entity media management
        PermissionEnum.MEDIA_UPLOAD,
        PermissionEnum.MEDIA_DELETE,

        // CONVERSATION: All except CONVERSATION_DELETE_ANY
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_VIEW_ANY,
        PermissionEnum.CONVERSATION_VIEW_ALL,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_REPLY_ANY,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_ANY,
        PermissionEnum.CONVERSATION_BLOCK_OWN,
        PermissionEnum.CONVERSATION_BLOCK_ANY,

        // PLATFORM SETTINGS V1 (SPEC-156): ADMIN gets all gates except MAINTENANCE_MODE_WRITE (SUPER_ADMIN-only).
        PermissionEnum.SETTINGS_GENERAL_VIEW,
        PermissionEnum.SETTINGS_GENERAL_WRITE,
        PermissionEnum.BILLING_SETTINGS_VIEW,
        PermissionEnum.BILLING_SETTINGS_WRITE,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF,

        // MODERATION: Content auto-moderation management (SPEC-195)
        PermissionEnum.MODERATION_TERM_VIEW,
        PermissionEnum.MODERATION_TERM_CREATE,
        PermissionEnum.MODERATION_TERM_UPDATE,
        PermissionEnum.MODERATION_TERM_DELETE,
        PermissionEnum.MODERATION_TERM_RESTORE,
        PermissionEnum.MODERATION_TERM_HARD_DELETE,
        PermissionEnum.MODERATION_THRESHOLD_VIEW,
        PermissionEnum.MODERATION_THRESHOLD_UPDATE,
        PermissionEnum.MODERATION_THRESHOLD_RESTORE,
        PermissionEnum.MODERATION_THRESHOLD_HARD_DELETE,

        // HOS-1077: per-vertical staff permissions for venue and experiences.
        PermissionEnum.VENUE_CREATE,
        PermissionEnum.VENUE_VIEW_ALL,
        PermissionEnum.VENUE_EDIT_ALL,
        PermissionEnum.VENUE_DELETE,
        PermissionEnum.VENUE_MODERATE_REVIEW,
        PermissionEnum.VENUE_MODERATION_CHANGE,
        PermissionEnum.VENUE_VERIFY, // HOS-3048
        PermissionEnum.EXPERIENCE_CREATE,
        PermissionEnum.EXPERIENCE_VIEW_ALL,
        PermissionEnum.EXPERIENCE_EDIT_ALL,
        PermissionEnum.EXPERIENCE_DELETE,
        PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        PermissionEnum.EXPERIENCE_MODERATION_CHANGE,
        PermissionEnum.EXPERIENCE_VERIFY, // HOS-3048

        // PARTNER: Partner directory billing + admin management (SPEC-271).
        PermissionEnum.PARTNER_VIEW_ALL,
        PermissionEnum.PARTNER_MANAGE,
        PermissionEnum.PARTNER_RESOLVE_APPLICATION,
        PermissionEnum.PARTNER_EMPTY_PRESENCE,

        // PARTNER_TYPE (HOS-2336): admin-managed partner type catalog.
        // Staff-only; the public catalog read needs no permission.
        PermissionEnum.PARTNER_TYPE_VIEW,
        PermissionEnum.PARTNER_TYPE_CREATE,
        PermissionEnum.PARTNER_TYPE_UPDATE,
        PermissionEnum.PARTNER_TYPE_DELETE,
        PermissionEnum.PARTNER_TYPE_RESTORE,

        // ALLIANCE_LEAD: Alliance leads admin inbox — partner/sponsor/editor/service_provider (HOS-277).
        PermissionEnum.ALLIANCE_LEAD_VIEW_ALL,
        PermissionEnum.ALLIANCE_LEAD_MANAGE,

        // HOST_TRADE: Admin-curated host trades directory (SPEC-241) — full CRUD.
        PermissionEnum.HOST_TRADE_VIEW,
        PermissionEnum.HOST_TRADE_VIEW_ALL,
        PermissionEnum.HOST_TRADE_CREATE,
        PermissionEnum.HOST_TRADE_UPDATE,
        PermissionEnum.HOST_TRADE_DELETE,
        PermissionEnum.HOST_TRADE_RESTORE,
        PermissionEnum.HOST_TRADE_HARD_DELETE,

        // HOST_TRADE usage + reviews (HOS-376). Staff-only: reading the
        // moderation queue, deciding on it, and lifting a provider's
        // declaration suspension are all separate authorities.
        PermissionEnum.HOST_TRADE_REVIEW_CREATE,
        PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL,
        PermissionEnum.HOST_TRADE_REVIEW_MODERATE,
        PermissionEnum.HOST_TRADE_USAGE_VIEW_ALL,
        PermissionEnum.HOST_TRADE_USAGE_MANAGE,

        // HOST_TRADE_CATEGORY (HOS-919): admin-managed provider trade category
        // catalog. Staff-only, mirroring who writes HOST_TRADE today; the
        // public catalog read needs no permission.
        PermissionEnum.HOST_TRADE_CATEGORY_VIEW,
        PermissionEnum.HOST_TRADE_CATEGORY_CREATE,
        PermissionEnum.HOST_TRADE_CATEGORY_UPDATE,
        PermissionEnum.HOST_TRADE_CATEGORY_DELETE,
        PermissionEnum.HOST_TRADE_CATEGORY_RESTORE,

        // SOCIAL: Social media publish pipeline (SPEC-254) — full access.
        PermissionEnum.SOCIAL_POST_VIEW,
        PermissionEnum.SOCIAL_POST_CREATE,
        PermissionEnum.SOCIAL_POST_UPDATE,
        PermissionEnum.SOCIAL_POST_APPROVE,
        PermissionEnum.SOCIAL_POST_SCHEDULE,
        PermissionEnum.SOCIAL_POST_PAUSE,
        PermissionEnum.SOCIAL_POST_ARCHIVE,
        PermissionEnum.SOCIAL_POST_HARD_DELETE,
        PermissionEnum.SOCIAL_POST_VIEW_LOGS,
        PermissionEnum.SOCIAL_HASHTAG_VIEW,
        PermissionEnum.SOCIAL_HASHTAG_MANAGE,
        PermissionEnum.SOCIAL_HASHTAG_SET_MANAGE,
        PermissionEnum.SOCIAL_FOOTER_MANAGE,
        PermissionEnum.SOCIAL_CAMPAIGN_MANAGE,
        PermissionEnum.SOCIAL_BATCH_MANAGE,
        PermissionEnum.SOCIAL_AUDIENCE_MANAGE,
        PermissionEnum.SOCIAL_PLATFORM_MANAGE,
        PermissionEnum.SOCIAL_PLATFORM_FORMAT_VIEW,
        PermissionEnum.SOCIAL_ASSET_VIEW,
        PermissionEnum.SOCIAL_ASSET_MANAGE,
        PermissionEnum.SOCIAL_SETTINGS_MANAGE,
        PermissionEnum.SOCIAL_PUBLISH_LOG_VIEW,
        PermissionEnum.SOCIAL_AUDIT_LOG_VIEW,
        PermissionEnum.SOCIAL_DISPATCH_MANAGE
    ],

    // KNOWN DEBT (SPEC-169): CLIENT_MANAGER broad grants (USER_READ_ALL, ACCOMMODATION_VIEW_ALL,
    // ACCOMMODATION_VIEW_PRIVATE, DESTINATION_VIEW_ALL, DESTINATION_VIEW_PRIVATE) are intentionally
    // NOT tightened in SPEC-169. The role is currently unused, so owner-scoping it now would be
    // untestable churn. These grants are explicitly allow-listed in the AC-6 audit test
    // (packages/seed/test/role-permission-audit.test.ts) and tracked in
    // .qtm/specs/SPEC-169-role-permission-own-scoping/debt-items.md. Revisit when the role is
    // activated (likely alongside the per-user permission panel, SPEC-170).
    [RoleEnum.CLIENT_MANAGER]: [
        // USER: Client management permissions
        PermissionEnum.USER_READ_ALL,
        PermissionEnum.USER_CREATE,
        PermissionEnum.USER_DELETE,
        PermissionEnum.USER_VIEW_PROFILE,
        // USER_BLOCK removed (HOS-2766 D-7): banning is SUPER_ADMIN + ADMIN only.
        // Delta for live envs: data-migration 0215-hos-2766-client-manager-no-user-block.
        PermissionEnum.USER_RESTORE,
        PermissionEnum.USER_SOFT_DELETE_VIEW,
        PermissionEnum.USER_ACTIVITY_LOG_VIEW,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // USER_BOOKMARK_COLLECTION: Own collections management
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // ACCOMMODATION: View access for client support
        PermissionEnum.ACCOMMODATION_VIEW_ALL,
        PermissionEnum.ACCOMMODATION_VIEW_PRIVATE,

        // DESTINATION: View access
        PermissionEnum.DESTINATION_VIEW_ALL,
        PermissionEnum.DESTINATION_VIEW_PRIVATE,

        // SYSTEM: Dashboard and analytics
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.DASHBOARD_FULL_VIEW,
        PermissionEnum.STATS_VIEW,
        PermissionEnum.ANALYTICS_VIEW,
        PermissionEnum.NOTIFICATION_SEND,

        // ACCESS: APIs only — HOS-374 D-1/NG-3 removed ACCESS_PANEL_ADMIN and
        // ACCESS_API_ADMIN. The role is dormant today (see the KNOWN DEBT note
        // above), so this costs nothing now; if CLIENT_MANAGER is ever activated,
        // panel access is re-granted at that point, not preemptively.
        PermissionEnum.ACCESS_API_PUBLIC,

        // PLATFORM SETTINGS V1 (SPEC-156): Mi cuenta self-edit.
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF
    ],

    [RoleEnum.EDITOR]: [
        // EVENT: Create + manage own content only — HOS-374 §7.6.2 REVERSES the
        // SPEC-169 verdict below (OQ-2, owner-confirmed): EDITOR no longer sees or
        // edits every editor's content, only its own, authored from `/mi-cuenta`.
        // EVENT_UPDATE, EVENT_VIEW_ALL, EVENT_VIEW_PRIVATE and EVENT_VIEW_DRAFT are
        // removed; EVENT_VIEW_OWN / EVENT_UPDATE_OWN replace them.
        //
        // EVENT_PUBLISH_TOGGLE is ALSO removed, even though §7.6.2's permission
        // table doesn't name it: checkCanSetEventPublishState accepts the flat
        // *_PUBLISH_TOGGLE as an unconditional bypass. Leaving it on EDITOR would
        // let a plain editor publish ANY author's content and trivially defeat the
        // §7.6.3 state lock, making the whole author-scoped model decorative. Only
        // a trusted editor gets *_PUBLISH_OWN, granted per-user (§5.1.2).
        PermissionEnum.EVENT_CREATE,
        PermissionEnum.EVENT_VIEW_OWN,
        PermissionEnum.EVENT_UPDATE_OWN,
        PermissionEnum.EVENT_FEATURED_TOGGLE,
        PermissionEnum.EVENT_LOCATION_UPDATE,
        PermissionEnum.EVENT_LOCATION_LIFECYCLE_CHANGE,
        PermissionEnum.EVENT_ORGANIZER_MANAGE,
        PermissionEnum.EVENT_ORGANIZER_LIFECYCLE_CHANGE,
        // EVENT_ORGANIZER_CREATE only (NOSPEC:event-organizer-permissions): HOS-374
        // gives editors an inline "create an organizer" affordance inside the
        // event create form at `/mi-cuenta`, because `EventCreateHttpSchema
        // .organizerId` is a required UUID and an editor whose organizer isn't in
        // the catalog would otherwise be stuck. This is deliberately narrower than
        // the SUPER_ADMIN/ADMIN grant above — an editor must NOT be able to
        // list-admin, edit, delete, restore or hard-delete organizers, so none of
        // EVENT_ORGANIZER_VIEW / _UPDATE / _DELETE / _RESTORE / _HARD_DELETE are
        // granted here.
        PermissionEnum.EVENT_ORGANIZER_CREATE,
        PermissionEnum.EVENT_SLUG_MANAGE,
        PermissionEnum.EVENT_COMMENT_CREATE,
        // SPEC-165: EDITOR moderates event comments (view all states + approve/reject/delete).
        PermissionEnum.EVENT_COMMENT_VIEW,
        PermissionEnum.EVENT_COMMENT_MODERATE,

        // POST: Create + manage own content only — same HOS-374 reversal as EVENT
        // above. POST_UPDATE, POST_VIEW_ALL, POST_VIEW_PRIVATE, POST_VIEW_DRAFT and
        // POST_PUBLISH_TOGGLE are removed; POST_VIEW_OWN / POST_UPDATE_OWN replace
        // the view/update pair. See the EVENT block's comment for why
        // PUBLISH_TOGGLE goes too even though it predates this table.
        PermissionEnum.POST_CREATE,
        PermissionEnum.POST_VIEW_OWN,
        PermissionEnum.POST_UPDATE_OWN,
        PermissionEnum.POST_SPONSOR_MANAGE,
        PermissionEnum.POST_SPONSOR_LIFECYCLE_CHANGE,
        PermissionEnum.POST_TAGS_MANAGE,
        PermissionEnum.POST_FEATURED_TOGGLE,
        PermissionEnum.POST_SLUG_MANAGE,
        PermissionEnum.POST_COMMENT_CREATE,
        // SPEC-165: EDITOR moderates post comments (view all states + approve/reject/delete).
        PermissionEnum.POST_COMMENT_VIEW,
        PermissionEnum.POST_COMMENT_MODERATE,

        // USER: Basic profile permissions
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // USER_BOOKMARK: Own bookmarks + view any (moderator support)
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,
        PermissionEnum.USER_BOOKMARK_VIEW_ANY,

        // USER_BOOKMARK_COLLECTION: Own collections + view any (moderator support)
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW_ANY,

        // PUBLIC USER ACTIONS: All permissions
        PermissionEnum.ACCOMMODATION_REVIEW_CREATE,
        PermissionEnum.VENUE_REVIEW_CREATE,
        PermissionEnum.EXPERIENCE_REVIEW_CREATE,
        PermissionEnum.ACCOMMODATION_REVIEW_UPDATE,
        PermissionEnum.DESTINATION_REVIEW_CREATE,
        PermissionEnum.DESTINATION_REVIEW_UPDATE,

        PermissionEnum.HOST_CONTACT_VIEW,
        PermissionEnum.HOST_MESSAGE_SEND,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // ACCESS: APIs only — HOS-374 D-1 removed ACCESS_PANEL_ADMIN and
        // ACCESS_API_ADMIN. The editor authors from `/mi-cuenta` (a protected web
        // route, not the admin panel) and never needs either admin-tier gate again.
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.ACCESS_API_PUBLIC,

        // TAG: Editor scope per SPEC-086 (D-017)
        // Editors manage SYSTEM tags (read-only), own USER tags, can assign visible
        // tags, and fully manage POST_TAG SEO blog taxonomy.
        PermissionEnum.TAG_SYSTEM_VIEW,
        PermissionEnum.TAG_USER_CREATE,
        PermissionEnum.TAG_USER_UPDATE_OWN,
        PermissionEnum.TAG_USER_DELETE_OWN,
        PermissionEnum.TAG_USER_VIEW_OWN,
        PermissionEnum.TAG_ASSIGN_VIEW,
        PermissionEnum.TAG_ASSIGN_ADD,
        PermissionEnum.TAG_ASSIGN_REMOVE,

        // POST_TAG: SEO blog taxonomy permissions (SPEC-086)
        PermissionEnum.POST_TAG_VIEW,
        PermissionEnum.POST_TAG_CREATE,
        PermissionEnum.POST_TAG_UPDATE,
        PermissionEnum.POST_TAG_DELETE,
        PermissionEnum.POST_TAG_ASSIGN,

        // MEDIA: Cross-entity media management
        PermissionEnum.MEDIA_UPLOAD,
        PermissionEnum.MEDIA_DELETE,

        // NEWSLETTER: draft/view only — send stays admin-only (SPEC-155)
        PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW,
        PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE,
        PermissionEnum.NEWSLETTER_SUBSCRIBER_VIEW,

        // PLATFORM SETTINGS V1 (SPEC-156): Mi cuenta self-edit only.
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF
    ],

    [RoleEnum.HOST]: [
        // POST/EVENT: comment on blog posts and events (SPEC-165).
        PermissionEnum.POST_COMMENT_CREATE,
        PermissionEnum.EVENT_COMMENT_CREATE,

        // ACCOMMODATION: own accommodations only (SPEC-169: VIEW_OWN forces server-side owner
        // scoping on adminList + getById; VIEW_ALL removed — it was a cross-tenant read leak that
        // let a HOST list and open every accommodation via the admin endpoints reused by
        // /me/accommodations).
        PermissionEnum.ACCOMMODATION_CREATE,
        PermissionEnum.ACCOMMODATION_UPDATE_OWN,
        PermissionEnum.ACCOMMODATION_DELETE_OWN,
        PermissionEnum.ACCOMMODATION_RESTORE_OWN,
        PermissionEnum.ACCOMMODATION_PUBLISH,
        PermissionEnum.ACCOMMODATION_VIEW_OWN,
        PermissionEnum.ACCOMMODATION_TAGS_MANAGE,
        PermissionEnum.ACCOMMODATION_FEATURES_EDIT,
        PermissionEnum.ACCOMMODATION_AMENITIES_EDIT,
        PermissionEnum.ACCOMMODATION_GALLERY_MANAGE,
        PermissionEnum.ACCOMMODATION_CONTACT_UPDATE,
        PermissionEnum.ACCOMMODATION_SLUG_MANAGE,
        PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE, // HOS-43: own accommodations only (ownership enforced by the service layer)
        PermissionEnum.ACCOMMODATION_OCCUPANCY_VIEW, // HOS-43

        // ACCOMMODATION: Granular section permissions (for own accommodations)
        PermissionEnum.ACCOMMODATION_BASIC_INFO_EDIT,
        PermissionEnum.ACCOMMODATION_CONTACT_INFO_EDIT,
        PermissionEnum.ACCOMMODATION_LOCATION_EDIT,
        PermissionEnum.ACCOMMODATION_SERVICES_EDIT,
        PermissionEnum.ACCOMMODATION_PRICE_EDIT,
        PermissionEnum.ACCOMMODATION_SCHEDULE_EDIT,
        PermissionEnum.ACCOMMODATION_MEDIA_EDIT,
        PermissionEnum.ACCOMMODATION_FAQS_EDIT,
        PermissionEnum.ACCOMMODATION_STATES_EDIT,
        PermissionEnum.ACCOMMODATION_SEO_EDIT,
        PermissionEnum.ACCOMMODATION_ADMIN_INFO_EDIT,

        // ACCOMMODATION: Specific field permissions (limited)
        PermissionEnum.ACCOMMODATION_VISIBILITY_CHANGE,

        // USER: Basic profile permissions
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // USER_BOOKMARK: Own bookmarks
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,

        // USER_BOOKMARK_COLLECTION: Own collections
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // PUBLIC USER ACTIONS: All permissions
        PermissionEnum.ACCOMMODATION_REVIEW_CREATE,
        PermissionEnum.VENUE_REVIEW_CREATE,
        PermissionEnum.EXPERIENCE_REVIEW_CREATE,
        PermissionEnum.ACCOMMODATION_REVIEW_UPDATE,
        PermissionEnum.DESTINATION_REVIEW_CREATE,
        PermissionEnum.DESTINATION_REVIEW_UPDATE,

        PermissionEnum.HOST_CONTACT_VIEW,
        PermissionEnum.HOST_MESSAGE_SEND,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // SPONSORSHIP: Own sponsorships only (_OWN variants)
        PermissionEnum.SPONSORSHIP_VIEW_OWN,
        PermissionEnum.SPONSORSHIP_UPDATE_OWN,
        PermissionEnum.SPONSORSHIP_SOFT_DELETE_OWN,
        PermissionEnum.SPONSORSHIP_RESTORE_OWN,
        PermissionEnum.SPONSORSHIP_UPDATE_VISIBILITY_OWN,

        // OWNER_PROMOTION: create + own promotions (_OWN variants). CREATE is
        // gated downstream by `enforcePromotionLimit()` middleware against the
        // plan's MAX_ACTIVE_PROMOTIONS limit (owner-basico=0 blocks, owner-pro=3,
        // owner-premium=-1). Without CREATE the limit middleware is unreachable.
        PermissionEnum.OWNER_PROMOTION_CREATE,
        PermissionEnum.OWNER_PROMOTION_VIEW_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_OWN,
        PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN,
        PermissionEnum.OWNER_PROMOTION_RESTORE_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_OWN,

        // ACCESS: Basic dashboard access (HOST self-manages entirely in the web
        // app's /mi-cuenta — NOT the admin panel; ACCESS_PANEL_ADMIN is
        // intentionally absent here)
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.ACCESS_API_PUBLIC,

        // MEDIA: Cross-entity media management (HOST uploads images to own accommodations)
        PermissionEnum.MEDIA_UPLOAD,
        PermissionEnum.MEDIA_DELETE,

        // TAG: Host scope per SPEC-086 (D-017) — manages own USER tags, can view
        // SYSTEM tags (apply but not manage), and assigns tags to own entities.
        //
        // NOTE — TAG_SYSTEM_VIEW is intentional for HOST. It enables the tag picker
        // in accommodation edit forms to show SYSTEM tags as selectable options
        // (read-only listing inside the picker, NOT admin write access). Admin pages
        // at /platform/tags/system are gated separately on ACCESS_API_ADMIN per
        // SPEC-156, so HOST holding TAG_SYSTEM_VIEW does NOT grant admin access.
        // DO NOT remove this grant — it would break the accommodation tag picker.
        PermissionEnum.TAG_SYSTEM_VIEW,
        PermissionEnum.TAG_USER_CREATE,
        PermissionEnum.TAG_USER_UPDATE_OWN,
        PermissionEnum.TAG_USER_DELETE_OWN,
        PermissionEnum.TAG_USER_VIEW_OWN,
        PermissionEnum.TAG_ASSIGN_VIEW,
        PermissionEnum.TAG_ASSIGN_ADD,
        PermissionEnum.TAG_ASSIGN_REMOVE,

        // CONVERSATION: Own-scoped conversation management (owner replies and moderation)
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
        PermissionEnum.CONVERSATION_BLOCK_OWN,

        // PLATFORM SETTINGS V1 (SPEC-156): Mi cuenta self-edit.
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF,

        // HOST_TRADE: read-only access to the admin-curated host trades directory (SPEC-241).
        PermissionEnum.HOST_TRADE_VIEW,

        // HOS-376: rating a provider requires being a real host. This is the
        // ONLY one of the five HOS-376 permissions a non-staff role gets, and
        // granting it here (rather than to USER) is what stops a user who is
        // only a provider — a host_trades owner with no accommodations, who
        // therefore never earns the HOST role — from rating a competitor.
        PermissionEnum.HOST_TRADE_REVIEW_CREATE
    ],

    // ---------------------------------------------------------------------------
    [RoleEnum.VENUE_OWNER]: [
        // HOS-1077: owner rights are scoped to venue listings.
        //
        // Single owner write permission, mirroring SPEC-253 D2=b: one
        // `editOwn` covers every owner-accessible section, not ten per-section
        // permissions.
        PermissionEnum.VENUE_EDIT_OWN,

        // Creating a listing is the self-service owner path.
        PermissionEnum.VENUE_CREATE,

        // USER: Basic profile permissions
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // USER_BOOKMARK: Own bookmarks
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,

        // USER_BOOKMARK_COLLECTION: Own collections
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // ACCESS: Basic dashboard access (owner self-service now lives entirely
        // in the web app's /mi-cuenta — NOT the admin panel; ACCESS_PANEL_ADMIN
        // is intentionally absent here)
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.ACCESS_API_PUBLIC,

        // MEDIA: Upload and delete own images
        PermissionEnum.MEDIA_UPLOAD,
        PermissionEnum.MEDIA_DELETE,

        // CONVERSATION: Own-scoped conversations with guests
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
        PermissionEnum.CONVERSATION_BLOCK_OWN,

        // Mi cuenta self-edit (mirrors HOST)
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF,

        // OWNER_PROMOTION: the same six own-scoped permissions HOST holds, so a
        // venue owner can manage the promotions of their venues (HOS-2270). They
        // only gate the route; whether the plan includes promotions is the
        // `create_promotions` entitlement, checked by the listing-access pipeline.
        PermissionEnum.OWNER_PROMOTION_CREATE,
        PermissionEnum.OWNER_PROMOTION_VIEW_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_OWN,
        PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN,
        PermissionEnum.OWNER_PROMOTION_RESTORE_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_OWN
    ],

    [RoleEnum.EXPERIENCE_OWNER]: [
        // HOS-1077: owner rights are scoped to experience listings.
        //
        // Single owner write permission, mirroring SPEC-253 D2=b: one
        // `editOwn` covers every owner-accessible section, not ten per-section
        // permissions.
        PermissionEnum.EXPERIENCE_EDIT_OWN,

        // Creating a listing is the self-service owner path.
        PermissionEnum.EXPERIENCE_CREATE,

        // USER: Basic profile permissions
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // USER_BOOKMARK: Own bookmarks
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,

        // USER_BOOKMARK_COLLECTION: Own collections
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // ACCESS: Basic dashboard access (owner self-service now lives entirely
        // in the web app's /mi-cuenta — NOT the admin panel; ACCESS_PANEL_ADMIN
        // is intentionally absent here)
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.ACCESS_API_PUBLIC,

        // MEDIA: Upload and delete own images
        PermissionEnum.MEDIA_UPLOAD,
        PermissionEnum.MEDIA_DELETE,

        // CONVERSATION: Own-scoped conversations with guests
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
        PermissionEnum.CONVERSATION_BLOCK_OWN,

        // Mi cuenta self-edit (mirrors HOST)
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF,

        // OWNER_PROMOTION: the same six own-scoped permissions HOST and VENUE_OWNER hold,
        // so an experience owner can manage the promotions of their experiences
        // (HOS-2705). They only gate the route; whether the plan includes promotions is
        // the `create_promotions` entitlement, checked by the listing-access pipeline.
        PermissionEnum.OWNER_PROMOTION_CREATE,
        PermissionEnum.OWNER_PROMOTION_VIEW_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_OWN,
        PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN,
        PermissionEnum.OWNER_PROMOTION_RESTORE_OWN,
        PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_OWN
    ],

    /**
     * DEC-ENT-006📌1: the claim grants this role to the account that owns the partner listing.
     * Losing listing access never revokes the role; step 3 checks this owner family on writes.
     */
    [RoleEnum.PARTNER_OWNER]: [
        // PARTNER: One owner write permission for the partner's own listing (V7 step 3).
        PermissionEnum.PARTNER_EDIT_OWN,

        // USER: Basic profile permissions
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // USER_BOOKMARK: Own bookmarks
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,

        // USER_BOOKMARK_COLLECTION: Own collections
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // ACCESS: Basic dashboard access
        PermissionEnum.DASHBOARD_BASE_VIEW,
        PermissionEnum.ACCESS_API_PUBLIC,

        // Mi cuenta self-edit
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF
    ],

    [RoleEnum.USER]: [
        // SPEC-165: registered users (tourist role) may comment on posts and events.
        PermissionEnum.POST_COMMENT_CREATE,
        PermissionEnum.EVENT_COMMENT_CREATE,

        // USER: Basic profile permissions
        PermissionEnum.USER_VIEW_PROFILE,
        PermissionEnum.USER_UPDATE_PROFILE,
        PermissionEnum.USER_SETTINGS_UPDATE,

        // USER_BOOKMARK: Own bookmarks
        PermissionEnum.USER_BOOKMARK_CREATE,
        PermissionEnum.USER_BOOKMARK_UPDATE,
        PermissionEnum.USER_BOOKMARK_DELETE,
        PermissionEnum.USER_BOOKMARK_VIEW,
        PermissionEnum.USER_BOOKMARK_RESTORE,

        // USER_BOOKMARK_COLLECTION: Own collections
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // PUBLIC USER ACTIONS: All permissions
        PermissionEnum.ACCOMMODATION_REVIEW_CREATE,
        PermissionEnum.VENUE_REVIEW_CREATE,
        PermissionEnum.EXPERIENCE_REVIEW_CREATE,
        PermissionEnum.ACCOMMODATION_REVIEW_UPDATE,
        PermissionEnum.DESTINATION_REVIEW_CREATE,
        PermissionEnum.DESTINATION_REVIEW_UPDATE,

        PermissionEnum.HOST_CONTACT_VIEW,
        PermissionEnum.HOST_MESSAGE_SEND,

        // RECOMMENDATION: Personalized recommendations feed (SPEC-284, always own-scoped)
        PermissionEnum.RECOMMENDATION_VIEW,

        // ACCESS: Public API only
        PermissionEnum.ACCESS_API_PUBLIC,

        // PLATFORM SETTINGS V1 (SPEC-156): Mi cuenta self-edit.
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF
    ],

    [RoleEnum.SPONSOR]: [
        // SPONSORSHIP: Manage own sponsorships
        PermissionEnum.POST_SPONSORSHIP_VIEW,
        PermissionEnum.POST_SPONSORSHIP_CREATE,
        PermissionEnum.POST_SPONSORSHIP_MANAGE,

        // SPONSORSHIP: Own granular permissions (_OWN variants only)
        PermissionEnum.SPONSORSHIP_VIEW_OWN,
        PermissionEnum.SPONSORSHIP_UPDATE_OWN,
        PermissionEnum.SPONSORSHIP_SOFT_DELETE_OWN,
        PermissionEnum.SPONSORSHIP_RESTORE_OWN,
        PermissionEnum.SPONSORSHIP_UPDATE_VISIBILITY_OWN,

        // USER_BOOKMARK_COLLECTION: Own collections
        PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_UPDATE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_DELETE,
        PermissionEnum.USER_BOOKMARK_COLLECTION_VIEW,

        // ACCESS: Public API only
        PermissionEnum.ACCESS_API_PUBLIC,

        // PLATFORM SETTINGS V1 (SPEC-156): Mi cuenta self-edit.
        PermissionEnum.BILLING_VIEW_OWN,
        PermissionEnum.USER_UPDATE_SELF
    ],

    [RoleEnum.GUEST]: [
        // ACCESS: Public API only
        PermissionEnum.ACCESS_API_PUBLIC
    ],

    // SYSTEM role: non-loginable reserved account (SPEC-086 D-005).
    // Has no permissions — used only as assignedById for automated operations.
    [RoleEnum.SYSTEM]: []
} as const;

/**
 * Seeds role permissions by assigning permissions to roles.
 *
 * This function creates the role-permission relationships that define
 * what actions each role can perform in the system. It uses TypeScript
 * declarations for type safety and validation.
 *
 * The function:
 * - Processes all roles defined in ROLE_PERMISSIONS
 * - Checks for existing relationships to avoid duplicates
 * - Creates new role-permission assignments
 * - Provides progress tracking and detailed logging
 * - Handles errors gracefully
 *
 * @returns Promise that resolves when all role permissions are assigned
 *
 * @example
 * ```typescript
 * await seedRolePermissions();
 * // Creates relationships like:
 * // SUPER_ADMIN → ACCOMMODATION_CREATE
 * // ADMIN → USER_READ_ALL
 * // USER → USER_UPDATE_PROFILE
 * ```
 */
export async function seedRolePermissions(): Promise<void> {
    const separator = '#'.repeat(90);
    logger.info(`${separator}`);
    logger.info(`${STATUS_ICONS.Seed}  INITIALIZING ROLE PERMISSION ASSIGNMENT`);

    try {
        // Create the role permission model
        const rolePermissionModel = new RRolePermissionModel();

        let created = 0;
        let skipped = 0;

        // Calculate total number of role permissions to process
        const totalRolePermissions = Object.values(ROLE_PERMISSIONS).reduce(
            (total, permissions) => total + permissions.length,
            0
        );

        logger.info(`${STATUS_ICONS.Seed}  Total permissions to assign: ${totalRolePermissions}`);

        // Iterate through all roles and their assigned permissions
        for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
            for (const permission of permissions) {
                try {
                    // Check if the role permission already exists
                    const exists = await rolePermissionModel.findOne({
                        role: role as RoleEnum,
                        permission
                    });

                    if (exists) {
                        logger.info(
                            `[${created + skipped + 1} of ${totalRolePermissions}] - Role permission ${role} → ${permission} already exists, skipping`
                        );
                        skipped++;
                        continue;
                    }

                    // Create the role permission
                    await rolePermissionModel.create({
                        role: role as RoleEnum,
                        permission
                    });

                    const roleIcon =
                        role === RoleEnum.SUPER_ADMIN
                            ? ` ${STATUS_ICONS.UserSuperAdmin}`
                            : role === RoleEnum.ADMIN
                              ? ` ${STATUS_ICONS.UserAdmin}`
                              : role === RoleEnum.USER
                                ? ` ${STATUS_ICONS.User}`
                                : ` ${STATUS_ICONS.User}`;

                    created++;
                    logger.success({
                        msg: `[${created + skipped} of ${totalRolePermissions}] - Created role permission: ${role} → ${permission}${roleIcon}`
                    });

                    // Track in summary
                    summaryTracker.trackSuccess('Role Permissions');
                } catch (error) {
                    logger.error(
                        `Failed to create role permission ${role} → ${permission}: ${
                            (error as Error).message
                        }`
                    );
                    summaryTracker.trackError(
                        'Role Permissions',
                        `${role}-${permission}`,
                        (error as Error).message
                    );
                }
            }
        }

        logger.info(`${separator}`);
        logger.success({
            msg: `${STATUS_ICONS.Success}  ROLE PERMISSION ASSIGNMENT COMPLETED: ${created} created, ${skipped} skipped`
        });
    } catch (error) {
        logger.error(
            `${STATUS_ICONS.Error}  ERROR IN ROLE PERMISSION ASSIGNMENT: ${(error as Error).message}`
        );
        throw error;
    }
}

/**
 * Exported internals for unit testing.
 * Do not use these outside of tests.
 */
export const _internals = {
    ROLE_PERMISSIONS
};
