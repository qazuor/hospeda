/**
 * @file plan-comparison-listing-rows.ts
 * @description Row and group configs of the venue and experience plan comparison tables
 * (HOS-1032). Split out of `plan-comparison-rows.ts` to keep both files within the project's
 * 500-line budget; `plan-comparison-rows.ts` re-exports every name, so importers are unchanged.
 */

import { EntitlementKeyEnum, LimitKeyEnum, resolveSectionBusinessLines } from '@repo/schemas';
import { buildCatalogComparisonGroup } from './plan-comparison-catalog-rows';
import type { GroupConfig, RowConfig } from './plan-comparison-rows';
import { OWNER_AS_TOURIST_ROWS } from './plan-comparison-tourist-rows';

// ---------------------------------------------------------------------------
// Venue and experience rows (HOS-1032)
// ---------------------------------------------------------------------------
//
// The two verticals get their own rows rather than reusing the owner ones,
// because they grant entirely different keys: `EDIT_VENUE_INFO` is not
// `EDIT_ACCOMMODATION_INFO`, and a row asking for the accommodation key would
// render every venue or experience tier as "not included". They are also kept apart from
// EACH OTHER — `venue` and `experience` are separate product domains and
// no surface may group them under a shared "Comercio" (HOS-941 R-3).
//
// Every cell names a real key off `plans.config.ts`, so a tier the owner
// activates later (or a key added to a plan's entitlements)
// is reflected with no edit here — the same property that keeps the owner and
// tourist tables honest.

/**
 * The listing capabilities the plan cards announce for venue and experience beyond publishing
 * and editing. Each stays hidden until a loaded plan grants it, because all of them arrive
 * through seed data-migrations and not through the baseline catalog.
 *
 * @param params.photoLimitKey - The vertical's own photos-per-listing cap key.
 * @returns The rows, bound to that vertical's photo cap.
 */
function listingCapabilityRows({
    photoLimitKey,
    photoRowId
}: {
    readonly photoLimitKey: LimitKeyEnum;
    readonly photoRowId: 'venuePhotos' | 'experiencePhotos';
}): readonly RowConfig[] {
    return [
        {
            id: photoRowId,
            labelKey: `billing.comparison.limitLabel.${photoLimitKey}`,
            cell: { kind: 'limit', key: photoLimitKey },
            status: 'available',
            hideUntilGranted: true
        },
        {
            id: 'promotions',
            labelKey: 'billing.comparison.row.promotions',
            cell: { kind: 'limit', key: LimitKeyEnum.MAX_ACTIVE_PROMOTIONS },
            status: 'available',
            hideUntilGranted: true
        },
        {
            id: 'listingAdvancedStats',
            labelKey: 'billing.comparison.row.advancedStats',
            cell: {
                kind: 'entitlement',
                key: EntitlementKeyEnum.VIEW_ADVANCED_STATS,
                addonOffered: true
            },
            status: 'available',
            hideUntilGranted: true
        },
        {
            id: 'listingFeatured',
            labelKey: 'billing.comparison.row.featured',
            cell: {
                kind: 'entitlement',
                key: EntitlementKeyEnum.FEATURED_LISTING,
                addonOffered: true
            },
            status: 'available',
            hideUntilGranted: true
        },
        {
            id: 'listingRespondReviews',
            labelKey: 'billing.comparison.row.respondReviews',
            cell: { kind: 'entitlement', key: EntitlementKeyEnum.RESPOND_REVIEWS },
            status: 'available',
            hideUntilGranted: true
        }
    ];
}

/** The monthly AI quotas of a venue or experience plan, beyond the listing chat. */
const LISTING_AI_QUOTA_ROWS: readonly RowConfig[] = [
    {
        id: 'aiTranslate',
        labelKey: 'billing.comparison.row.aiTranslate',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_TRANSLATE_PER_MONTH },
        status: 'available',
        hideUntilGranted: true
    },
    {
        id: 'aiFaqDraft',
        labelKey: 'billing.comparison.limitLabel.max_ai_faq_draft_per_month',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_FAQ_DRAFT_PER_MONTH },
        status: 'available',
        hideUntilGranted: true
    }
];

/** What Tourist VIP inheritance gives the owner of a venue or experience. */
const AS_TOURIST_GROUP: GroupConfig = {
    id: 'asTourist',
    rows: OWNER_AS_TOURIST_ROWS,
    resolvesAgainstTouristVip: true
};

/** What a venue tier lets its owner publish and maintain. */
export const VENUE_LISTING_ROWS: readonly RowConfig[] = [
    {
        id: 'maxVenues',
        labelKey: 'billing.comparison.row.maxVenues',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_VENUES },
        status: 'available'
    },
    {
        id: 'publishVenue',
        labelKey: 'billing.comparison.row.publishVenue',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.PUBLISH_VENUE },
        status: 'available'
    },
    {
        id: 'editVenueInfo',
        labelKey: 'billing.comparison.row.editVenueInfo',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.EDIT_VENUE_INFO },
        status: 'available'
    },
    {
        id: 'basicStats',
        labelKey: 'billing.comparison.row.basicStats',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIEW_BASIC_STATS },
        status: 'available'
    }
];

/**
 * What a venue tier adds for the owner who runs events (HOS-2262). Every value comes from the
 * plan's own limits and entitlements; the notice rows stay hidden until a plan grants them, so
 * the table never advertises a tool nobody can buy yet.
 */
export const VENUE_EVENT_ROWS: readonly RowConfig[] = [
    {
        id: 'venueActiveEventsLimit',
        labelKey: 'billing.comparison.row.venueActiveEventsLimit',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS },
        status: 'available'
    },
    {
        id: 'venueEventStats',
        labelKey: 'billing.comparison.row.venueEventStats',
        // Sold on its own as the `advanced-stats-venue` add-on, so a plan without it reads
        // «con complemento» instead of «no incluido».
        cell: {
            kind: 'entitlement',
            key: EntitlementKeyEnum.VENUE_EVENT_STATS,
            addonOffered: true
        },
        status: 'available'
    },
    {
        id: 'venueEventNotifications',
        labelKey: 'billing.comparison.row.venueEventNotifications',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS },
        status: 'available',
        hideUntilGranted: true
    },
    {
        id: 'venueGuestListLimit',
        labelKey: 'billing.comparison.row.venueGuestListLimit',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE },
        status: 'available',
        hideUntilGranted: true,
        // Same «solo para locales de noche» mark as the guest list row, from the catalog.
        lineMarks: resolveSectionBusinessLines({ vertical: 'venue', sectionId: 'guestList' }).map(
            (line) => ({ value: line.value, urlSlug: line.urlSlug })
        )
    },
    {
        id: 'venueEventNotificationsLimit',
        labelKey: 'billing.comparison.row.venueEventNotificationsLimit',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_VENUE_EVENT_NOTIFICATIONS_PER_MONTH },
        status: 'available',
        hideUntilGranted: true
    }
];

/** What an experience tier lets its provider publish and maintain. */
export const EXPERIENCE_LISTING_ROWS: readonly RowConfig[] = [
    {
        id: 'maxExperiences',
        labelKey: 'billing.comparison.row.maxExperiences',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_EXPERIENCES },
        status: 'available'
    },
    {
        id: 'publishExperience',
        labelKey: 'billing.comparison.row.publishExperience',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.PUBLISH_EXPERIENCE },
        status: 'available'
    },
    {
        id: 'editExperienceInfo',
        labelKey: 'billing.comparison.row.editExperienceInfo',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.EDIT_EXPERIENCE_INFO },
        status: 'available'
    },
    {
        id: 'basicStats',
        labelKey: 'billing.comparison.row.basicStats',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIEW_BASIC_STATS },
        status: 'available'
    }
];

/** What the dearer experience tiers add for the visitor who books the outing. */
export const EXPERIENCE_SERVICE_ROWS: readonly RowConfig[] = [
    {
        id: 'experienceDepartureLimit',
        labelKey: 'billing.comparison.row.experienceDepartureLimit',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES, addonOffered: true },
        status: 'available'
    },
    {
        id: 'experienceCertificate',
        labelKey: 'billing.comparison.row.experienceCertificate',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.ISSUE_EXPERIENCE_CERTIFICATE },
        status: 'available'
    }
];

/**
 * The rows both verticals share, differing only in which AI-chat cap they read.
 *
 * A function rather than two hand-written copies: the PDF row is identical and
 * the chat row differs by exactly one key, so writing them out twice is two
 * things to keep in step for one line of real difference.
 *
 * @param params.aiChatLimitKey - The vertical's own monthly AI-chat cap key.
 * @param params.ownVideoKey - The vertical's own-MP4 upload entitlement key.
 * @returns The shared rows, bound to that vertical's cap.
 */
function listingExtrasRows({
    aiChatLimitKey,
    ownVideoKey
}: {
    readonly aiChatLimitKey: LimitKeyEnum;
    /** The vertical's own-MP4 upload key (HOS-3121). */
    readonly ownVideoKey: EntitlementKeyEnum;
}): readonly RowConfig[] {
    return [
        {
            id: 'vipOnlyPromotions',
            labelKey: 'billing.comparison.row.vipOnlyPromotions',
            // HOS-2706: included in Premium, sold as the `solo-vip` add-on for the other tiers.
            cell: {
                kind: 'entitlement',
                key: EntitlementKeyEnum.VIP_ONLY_PROMOTIONS,
                addonOffered: true
            },
            status: 'available'
        },
        {
            id: 'ownVideo',
            labelKey: 'billing.comparison.row.ownVideo',
            cell: { kind: 'entitlement', key: ownVideoKey, addonOffered: true },
            status: 'available'
        },
        {
            id: 'listingPdf',
            labelKey: 'billing.comparison.row.listingPdf',
            cell: { kind: 'entitlement', key: EntitlementKeyEnum.DOWNLOAD_LISTING_PDF },
            status: 'available'
        },
        {
            id: 'aiChatListing',
            labelKey: 'billing.comparison.row.aiChatListing',
            cell: { kind: 'limit', key: aiChatLimitKey },
            status: 'available'
        }
    ];
}

export const VENUE_GROUPS: readonly GroupConfig[] = [
    AS_TOURIST_GROUP,
    {
        id: 'venueListing',
        rows: [
            ...VENUE_LISTING_ROWS,
            ...listingCapabilityRows({
                photoLimitKey: LimitKeyEnum.MAX_PHOTOS_PER_VENUE,
                photoRowId: 'venuePhotos'
            })
        ]
    },
    buildCatalogComparisonGroup({ vertical: 'venue' }),
    { id: 'venueEvents', rows: VENUE_EVENT_ROWS },
    {
        id: 'listingExtras',
        rows: [
            ...listingExtrasRows({
                aiChatLimitKey: LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH,
                ownVideoKey: EntitlementKeyEnum.CAN_UPLOAD_VENUE_VIDEO
            }),
            ...LISTING_AI_QUOTA_ROWS
        ]
    }
];

export const EXPERIENCE_GROUPS: readonly GroupConfig[] = [
    AS_TOURIST_GROUP,
    {
        id: 'experienceListing',
        rows: [
            ...EXPERIENCE_LISTING_ROWS,
            ...listingCapabilityRows({
                photoLimitKey: LimitKeyEnum.MAX_PHOTOS_PER_EXPERIENCE,
                photoRowId: 'experiencePhotos'
            })
        ]
    },
    buildCatalogComparisonGroup({ vertical: 'experience' }),
    { id: 'experienceService', rows: EXPERIENCE_SERVICE_ROWS },
    {
        id: 'listingExtras',
        rows: [
            ...listingExtrasRows({
                aiChatLimitKey: LimitKeyEnum.MAX_AI_CHAT_EXPERIENCE_PER_MONTH,
                ownVideoKey: EntitlementKeyEnum.CAN_UPLOAD_EXPERIENCE_VIDEO
            }),
            ...LISTING_AI_QUOTA_ROWS
        ]
    }
];
