/**
 * @file entity-paths.ts
 * @description The addresses of the panel sections, in one place (HOS-4249).
 *
 * Data only. Each value is the `to` of a route that exists today, so a typed `Link` accepts it
 * and a wrong one does not compile. To move a section, change its constant and its folder.
 * API paths and web links do not belong here.
 */

/** The list, detail, edit and create address of each section; a section without one omits it. */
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
    amenities: {
        list: '/content/accommodation-amenities',
        detail: '/content/accommodation-amenities/$id',
        edit: '/content/accommodation-amenities/$id/edit',
        create: '/content/accommodation-amenities/new'
    },
    attractions: {
        list: '/content/destination-attractions',
        detail: '/content/destination-attractions/$id',
        edit: '/content/destination-attractions/$id/edit',
        create: '/content/destination-attractions/new'
    },
    conversations: {
        list: '/conversations'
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
        create: '/events/locations/new'
    },
    eventOrganizers: {
        list: '/events/organizers',
        detail: '/events/organizers/$id',
        create: '/events/organizers/new'
    },
    experiences: {
        list: '/experiences',
        detail: '/experiences/$id',
        edit: '/experiences/$id/edit',
        create: '/experiences/new'
    },
    events: {
        list: '/events',
        detail: '/events/$id',
        edit: '/events/$id/edit',
        create: '/events/new'
    },
    features: {
        list: '/content/accommodation-features',
        detail: '/content/accommodation-features/$id',
        edit: '/content/accommodation-features/$id/edit',
        create: '/content/accommodation-features/new'
    },
    internalTags: {
        list: '/platform/tags/internal',
        create: '/platform/tags/internal/new'
    },
    myAccommodations: {
        list: '/me/accommodations'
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
    pointsOfInterest: {
        list: '/content/points-of-interest',
        detail: '/content/points-of-interest/$id',
        edit: '/content/points-of-interest/$id/edit',
        create: '/content/points-of-interest/new'
    },
    postTags: {
        list: '/tags/post-tags',
        create: '/tags/post-tags/new'
    },
    posts: {
        list: '/posts',
        detail: '/posts/$id',
        edit: '/posts/$id/edit',
        create: '/posts/new'
    },
    promoCodes: {
        list: '/billing/promo-codes'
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
        create: '/sponsors/new'
    },
    systemTags: {
        list: '/platform/tags/system',
        create: '/platform/tags/system/new'
    },
    usageAnalytics: {
        list: '/analytics/usage'
    },
    users: {
        list: '/access/users',
        detail: '/access/users/$id',
        create: '/access/users/new'
    },
    venues: {
        list: '/venues',
        detail: '/venues/$id',
        edit: '/venues/$id/edit',
        create: '/venues/new'
    }
} as const;
