/**
 * @file entity-paths.ts
 * @description The addresses of the panel sections, in one place (HOS-4249).
 *
 * Data only. Each value is the `to` of a route that exists today, so a typed `Link` accepts it
 * and a wrong one does not compile. To move a section, change its constant and its folder.
 * API paths and web links do not belong here.
 */

/** The list address of each section plus its detail, edit, create or action pages; a section without one omits it. */
export const ADMIN_ROUTES = {
    accommodations: {
        list: '/accommodations',
        detail: '/accommodations/$id',
        edit: '/accommodations/$id/edit',
        create: '/accommodations/new'
    },
    accountProfile: {
        list: '/account/profile'
    },
    aiConversations: {
        list: '/ai/conversations',
        detail: '/ai/conversations/$id'
    },
    amenities: {
        list: '/content/accommodation-amenities',
        detail: '/content/accommodation-amenities/$id',
        edit: '/content/accommodation-amenities/$id/edit',
        create: '/content/accommodation-amenities/new'
    },
    appLogs: {
        list: '/platform/ops/logs'
    },
    attractions: {
        list: '/content/destination-attractions',
        detail: '/content/destination-attractions/$id',
        edit: '/content/destination-attractions/$id/edit',
        create: '/content/destination-attractions/new'
    },
    auditLogs: {
        list: '/platform/ops/audit-logs'
    },
    comments: {
        list: '/comments'
    },
    conversations: {
        list: '/conversations',
        detail: '/conversations/$id'
    },
    dashboard: {
        list: '/dashboard'
    },
    destinations: {
        list: '/destinations',
        detail: '/destinations/$id',
        create: '/destinations/new'
    },
    directEmails: {
        list: '/direct-emails',
        detail: '/direct-emails/$messageId',
        create: '/direct-emails/new'
    },
    eventLocations: {
        list: '/events/locations',
        detail: '/events/locations/$id',
        edit: '/events/locations/$id/edit',
        create: '/events/locations/new'
    },
    eventOrganizers: {
        list: '/events/organizers',
        detail: '/events/organizers/$id',
        edit: '/events/organizers/$id/edit',
        create: '/events/organizers/new'
    },
    events: {
        list: '/events',
        detail: '/events/$id',
        edit: '/events/$id/edit',
        create: '/events/new'
    },
    experiences: {
        list: '/experiences',
        detail: '/experiences/$id',
        edit: '/experiences/$id/edit',
        create: '/experiences/new'
    },
    features: {
        list: '/content/accommodation-features',
        detail: '/content/accommodation-features/$id',
        edit: '/content/accommodation-features/$id/edit',
        create: '/content/accommodation-features/new'
    },
    hostTrades: {
        list: '/platform/host-trades',
        detail: '/platform/host-trades/$id',
        edit: '/platform/host-trades/$id/edit',
        create: '/platform/host-trades/new'
    },
    integrations: {
        list: '/platform/integrations',
        detail: '/platform/integrations/$id'
    },
    internalTags: {
        list: '/platform/tags/internal',
        edit: '/platform/tags/internal/$id/edit',
        create: '/platform/tags/internal/new'
    },
    mcpActivity: {
        list: '/platform/ops/mcp-activity'
    },
    moderationTerms: {
        list: '/content/moderation-terms',
        create: '/content/moderation-terms/new'
    },
    moderationThresholds: {
        list: '/content/moderation-thresholds'
    },
    newsletterCampaigns: {
        list: '/newsletter/campaigns',
        detail: '/newsletter/campaigns/$campaignId',
        create: '/newsletter/campaigns/new'
    },
    newsletterSchedules: {
        list: '/newsletter/schedules',
        detail: '/newsletter/schedules/$scheduleId',
        create: '/newsletter/schedules/new'
    },
    ownerPromotions: {
        list: '/billing/owner-promotions'
    },
    partners: {
        list: '/partners',
        detail: '/partners/$id',
        create: '/partners/new'
    },
    planMigration: {
        list: '/billing/plan-migration'
    },
    pointsOfInterest: {
        list: '/content/points-of-interest',
        detail: '/content/points-of-interest/$id',
        edit: '/content/points-of-interest/$id/edit',
        create: '/content/points-of-interest/new'
    },
    posts: {
        list: '/posts',
        detail: '/posts/$id',
        edit: '/posts/$id/edit',
        create: '/posts/new'
    },
    postTags: {
        list: '/tags/post-tags',
        edit: '/tags/post-tags/$id/edit',
        create: '/tags/post-tags/new'
    },
    promoCodes: {
        list: '/billing/promo-codes'
    },
    publicStats: {
        list: '/platform/public-stats'
    },
    qrCodes: {
        list: '/platform/qr-codes',
        detail: '/platform/qr-codes/$id',
        edit: '/platform/qr-codes/$id/edit',
        create: '/platform/qr-codes/new'
    },
    reconciliation: {
        list: '/billing/reconciliation'
    },
    securityLogs: {
        list: '/platform/ops/security-logs'
    },
    seoConfiguration: {
        list: '/platform/configuration/seo'
    },
    signin: {
        list: '/auth/signin'
    },
    sponsors: {
        list: '/sponsors',
        detail: '/sponsors/$id',
        edit: '/sponsors/$id/edit',
        create: '/sponsors/new'
    },
    subscriptions: {
        list: '/billing/subscriptions',
        detail: '/billing/subscriptions/$subscriptionId',
        cancellation: '/billing/subscriptions/$subscriptionId/cancellation',
        courtesy: '/billing/subscriptions/$subscriptionId/courtesy',
        pause: '/billing/subscriptions/$subscriptionId/pause',
        planChange: '/billing/subscriptions/$subscriptionId/plan-change',
        refunds: '/billing/subscriptions/$subscriptionId/refunds',
        revocation: '/billing/subscriptions/$subscriptionId/revocation'
    },
    systemTags: {
        list: '/platform/tags/system',
        create: '/platform/tags/system/new'
    },
    usageAnalytics: {
        list: '/analytics/usage'
    },
    userModerationTags: {
        list: '/tags/user-moderation'
    },
    users: {
        list: '/access/users',
        detail: '/access/users/$id',
        edit: '/access/users/$id/edit',
        create: '/access/users/new'
    },
    venues: {
        list: '/venues',
        detail: '/venues/$id',
        edit: '/venues/$id/edit',
        create: '/venues/new'
    },
    whatsappSpend: {
        list: '/ai/whatsapp-spend'
    }
} as const;
