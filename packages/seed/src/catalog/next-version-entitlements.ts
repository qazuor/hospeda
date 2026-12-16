/**
 * Catalog publications that come AFTER the immutable V2.4b baseline (migrations
 * 0144/0176). Each entry is published as a NEW plan version by a `contentOnly`
 * seed data-migration; the baseline is never edited, because GUARD:G18
 * (`scripts/check-catalog-sql.ts`) compares the baseline with the SQL migrations
 * wrote and a published version must not change.
 *
 * Single source: each migration reads its own list here, and the production
 * catalog source (`scripts/production-catalog/catalog.ts`) re-exports them. It
 * lives in the seed package because seed must not depend on the root `scripts/`
 * directory.
 *
 * One list per migration on purpose: a migration that already ran in a live
 * environment still runs for real on a fresh database (`contentOnly`), so adding
 * an entry to an existing list would make the OLD migration publish it too.
 */
export const PRODUCTION_PLAN_NEXT_VERSION_ENTITLEMENTS = [
    { vertical: 'accommodation', slug: 'owner-basico', key: 'can_embed_video' }
] as const;

/** One entitlement grant published as part of a next plan version (HOS-2037, migration 0133). */
export type NextVersionEntitlement = (typeof PRODUCTION_PLAN_NEXT_VERSION_ENTITLEMENTS)[number];

/**
 * HOS-3065: video links are included in every version of Básico, Pro and Premium
 * for venues and experiences. Applied by 0219 on existing and fresh databases;
 * kept out of the frozen SQL catalog load (G18), like the HOS-2037 declaration.
 */
export const PRODUCTION_PLAN_VIDEO_LINK_GRANTS = [
    { vertical: 'venue', slug: 'venue-basico', key: 'can_embed_video' },
    { vertical: 'venue', slug: 'venue-pro', key: 'can_embed_video' },
    { vertical: 'venue', slug: 'venue-premium', key: 'can_embed_video' },
    { vertical: 'experience', slug: 'experience-basico', key: 'can_embed_video' },
    { vertical: 'experience', slug: 'experience-pro', key: 'can_embed_video' },
    { vertical: 'experience', slug: 'experience-premium', key: 'can_embed_video' }
] as const;

/**
 * HOS-2077 (owner decision, 2026-11-08): AI chat on the venue and experience
 * Basic (20/month) and Pro (100/month) plans. Read by migration 0156.
 *
 * Each entry adds one metered entitlement row and raises one limit row of the
 * plan's current version; the row's `planQuota` equals the limit. `trialQuota`
 * follows the catalog convention for a metered owner entitlement: it is the
 * quota the trial gets, which the trial takes from the LOWEST-rank sellable plan
 * (Basic), so it is the Basic quota on every rank (accommodation: 50 on Basic,
 * Pro and Premium). The trial resolution (`trial-ratchet.ts`) never reads it, it
 * reads the Basic limit row; the column is still required together with
 * `planQuota` (`ck_plan_version_entitlement_quotas_together`).
 */
export const PRODUCTION_PLAN_NEXT_VERSION_QUOTA_GRANTS = [
    {
        vertical: 'venue',
        slug: 'venue-basico',
        entitlement: { key: 'ai_chat', planQuota: 20, trialQuota: 20 },
        limit: { key: 'max_ai_chat_venue_per_month', value: 20 }
    },
    {
        vertical: 'venue',
        slug: 'venue-pro',
        entitlement: { key: 'ai_chat', planQuota: 100, trialQuota: 20 },
        limit: { key: 'max_ai_chat_venue_per_month', value: 100 }
    },
    {
        vertical: 'experience',
        slug: 'experience-basico',
        entitlement: { key: 'ai_chat', planQuota: 20, trialQuota: 20 },
        limit: { key: 'max_ai_chat_experience_per_month', value: 20 }
    },
    {
        vertical: 'experience',
        slug: 'experience-pro',
        entitlement: { key: 'ai_chat', planQuota: 100, trialQuota: 20 },
        limit: { key: 'max_ai_chat_experience_per_month', value: 100 }
    }
] as const;

/** One metered entitlement plus the limit it raises, published as a next plan version. */
export type NextVersionQuotaGrant = (typeof PRODUCTION_PLAN_NEXT_VERSION_QUOTA_GRANTS)[number];

/**
 * HOS-2398 (owner decisions, 2026-11-20 04:29): the tourist entitlements and the
 * tourist limits come off the nine sellable owner plans. Read by migration 0188.
 *
 * Those rows only count in the owner vertical, where nobody reads them (every
 * reader of these keys passes the TOURIST vertical). What an owner gets as a
 * tourist arrives by Tourist VIP inheritance (`resolveTouristVipInheritance`),
 * which grants the Tourist VIP plan's own rows, so removing them reduces nothing.
 *
 * `ai_chat` and the owner chat limits (`max_ai_chat_per_month`, `max_ai_chat_venue_per_month`,
 * `max_ai_chat_experience_per_month`)
 * are owner capabilities with their own quota and are deliberately NOT here.
 */
export const OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS = [
    'save_favorites',
    'write_reviews',
    'read_reviews',
    'price_alerts',
    'exclusive_deals',
    'vip_support',
    'vip_visibility_access',
    'vip_promotions_access',
    'can_compare_accommodations',
    'can_attach_review_photos',
    'can_view_search_history',
    'can_view_recommendations',
    'can_contact_whatsapp_display',
    'can_contact_whatsapp_direct',
    'can_use_collections'
] as const;

/** HOS-2398: the tourist limits removed from the owner plans together with their entitlements. */
export const OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS = [
    'max_favorites',
    'max_active_alerts',
    'max_compare_items',
    'max_ai_search_per_month',
    'max_ai_chat_consumer_per_month',
    'max_search_history_entries',
    'max_collections'
] as const;

/** HOS-2398: the nine sellable owner plans that receive a version without the tourist keys. */
export const PRODUCTION_PLAN_NEXT_VERSION_TOURIST_KEY_REMOVALS = [
    { vertical: 'accommodation', slug: 'owner-basico' },
    { vertical: 'accommodation', slug: 'owner-pro' },
    { vertical: 'accommodation', slug: 'owner-premium' },
    { vertical: 'venue', slug: 'venue-basico' },
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'experience', slug: 'experience-basico' },
    { vertical: 'experience', slug: 'experience-pro' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;

/** One owner plan published without the tourist keys (HOS-2398, migration 0188). */
export type NextVersionTouristKeyRemoval =
    (typeof PRODUCTION_PLAN_NEXT_VERSION_TOURIST_KEY_REMOVALS)[number];

/**
 * HOS-2589 D-4 (owner decision, 2026-11-24): every sellable accommodation and venue
 * owner plan may publish «Solo VIP» promotions on day one. Read by data-migration
 * 0191, which grants the key to EVERY version of these plans through the bounded
 * additive-grant lane, so live subscribers (pinned to their version) receive it too.
 * Restricting it later is a catalog edit: publish a version without the key.
 */
export const PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_GRANTS = [
    { vertical: 'accommodation', slug: 'owner-basico' },
    { vertical: 'accommodation', slug: 'owner-pro' },
    { vertical: 'accommodation', slug: 'owner-premium' },
    { vertical: 'venue', slug: 'venue-basico' },
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'venue', slug: 'venue-premium' }
] as const;

/**
 * HOS-2589 M-4 (owner decision, 2026-11-24): how many «para todos» promotions a
 * non-VIP tourist sees in full per page. A limit row on the TOURIST floor plan, read
 * by data-migration 0191; code reads it from the effective set, never from here.
 */
export const PRODUCTION_PLAN_FREE_VISIBLE_PROMOTIONS_LIMIT = {
    vertical: 'tourist',
    slug: 'floor',
    limit: { key: 'max_free_visible_promotions', value: 3 }
} as const;

/** HOS-2495: gallery limits granted to every version of the six commercial listing plans. */
export const PRODUCTION_PLAN_LISTING_PHOTO_LIMIT_GRANTS = [
    { vertical: 'venue', slug: 'venue-basico', limit: { key: 'max_photos_per_venue', value: 15 } },
    { vertical: 'venue', slug: 'venue-pro', limit: { key: 'max_photos_per_venue', value: 30 } },
    { vertical: 'venue', slug: 'venue-premium', limit: { key: 'max_photos_per_venue', value: 50 } },
    {
        vertical: 'experience',
        slug: 'experience-basico',
        limit: { key: 'max_photos_per_experience', value: 15 }
    },
    {
        vertical: 'experience',
        slug: 'experience-pro',
        limit: { key: 'max_photos_per_experience', value: 30 }
    },
    {
        vertical: 'experience',
        slug: 'experience-premium',
        limit: { key: 'max_photos_per_experience', value: 50 }
    }
] as const;

/**
 * HOS-2184 G-6 (owner decision, 2026-11-25): every plan of the accommodation, venue
 * and experience verticals grants the AI assistant connector (MCP) on day one: the
 * three sellable plans and the pre-trial plan of each. Read by data-migration 0193,
 * which grants the global `ai_assistant_access` key to EVERY version of these plans
 * through the bounded additive-grant lane, so live subscribers (pinned to their
 * version) receive it too.
 *
 * Deliberately absent: the `floor` plans (an owner whose paid plan or trial ended
 * gets the «not included in your plan» answer), the `trial` plans (the trial derives
 * its entitlements from Premium, `trial-ratchet.ts`), and the tourist and partner
 * verticals. Restricting it later is a catalog edit: publish a version without it.
 */
export const PRODUCTION_PLAN_AI_ASSISTANT_ACCESS_GRANTS = [
    { vertical: 'accommodation', slug: 'owner-basico' },
    { vertical: 'accommodation', slug: 'owner-pro' },
    { vertical: 'accommodation', slug: 'owner-premium' },
    { vertical: 'accommodation', slug: 'pre-trial' },
    { vertical: 'venue', slug: 'venue-basico' },
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'venue', slug: 'pre-trial' },
    { vertical: 'experience', slug: 'experience-basico' },
    { vertical: 'experience', slug: 'experience-pro' },
    { vertical: 'experience', slug: 'experience-premium' },
    { vertical: 'experience', slug: 'pre-trial' }
] as const;

/**
 * HOS-2658 (owner decision, 2026-11-26): AI translation on venue and experience
 * plans, same values as accommodation (`0144_production_plan_catalog.sql`). Read
 * by data-migration 0195, which grants `ai_translate` (plan and trial quota) and
 * `max_ai_translate_per_month` to EVERY version of these plans through the bounded
 * additive-grant lane, so live subscribers (pinned to their version) receive it
 * too. A version that already holds a key is left untouched.
 */
export const PRODUCTION_PLAN_AI_TRANSLATE_GRANTS = [
    {
        vertical: 'venue',
        slug: 'venue-basico',
        entitlement: { key: 'ai_translate', planQuota: 200, trialQuota: 200 },
        limit: { key: 'max_ai_translate_per_month', value: 200 }
    },
    {
        vertical: 'venue',
        slug: 'venue-pro',
        entitlement: { key: 'ai_translate', planQuota: 1000, trialQuota: 200 },
        limit: { key: 'max_ai_translate_per_month', value: 1000 }
    },
    {
        vertical: 'venue',
        slug: 'venue-premium',
        entitlement: { key: 'ai_translate', planQuota: 5000, trialQuota: 200 },
        limit: { key: 'max_ai_translate_per_month', value: 5000 }
    },
    {
        vertical: 'experience',
        slug: 'experience-basico',
        entitlement: { key: 'ai_translate', planQuota: 200, trialQuota: 200 },
        limit: { key: 'max_ai_translate_per_month', value: 200 }
    },
    {
        vertical: 'experience',
        slug: 'experience-pro',
        entitlement: { key: 'ai_translate', planQuota: 1000, trialQuota: 200 },
        limit: { key: 'max_ai_translate_per_month', value: 1000 }
    },
    {
        vertical: 'experience',
        slug: 'experience-premium',
        entitlement: { key: 'ai_translate', planQuota: 5000, trialQuota: 200 },
        limit: { key: 'max_ai_translate_per_month', value: 5000 }
    }
] as const;

/**
 * HOS-2180 (owner decision PM-641 of 2026-11-13): the venue and experience Pro and
 * Premium plans feature listings on day one. Read by data-migration 0194, which
 * grants the global `featured_listing` key to EVERY version of these plans through
 * the bounded additive-grant lane, so live subscribers (pinned to their version)
 * receive it too.
 *
 * The accommodation plans already carry it in the 0144 baseline. Deliberately
 * absent: the trial plans, because PM-627 says TRIAL never features listings.
 * Restricting it later is a catalog edit: publish a version without the key.
 */
export const PRODUCTION_PLAN_FEATURED_LISTING_GRANTS = [
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'experience', slug: 'experience-pro' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;

/**
 * HOS-2185 T-041 (owner decision, 2026-12-05): the Premium plan of the accommodation,
 * venue and experience verticals carries the WhatsApp assistant: the global
 * `whatsapp_assistant_access` key plus 300 interactions per month. The value is
 * catalog data, adjustable later without code.
 *
 * Read by data-migration 0202, which grants both keys to EVERY version of these
 * plans through the bounded additive-grant lane, so live subscribers (pinned to
 * their version) receive them too. The pilot cohort is narrowed in the WhatsApp gate
 * by `HOSPEDA_WHATSAPP_PILOT_USER_IDS` (T-046), not here. Deliberately absent: Basico and Pro, the `trial` and `pre-trial` plans
 * and the `floor` plans.
 */
export const PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS = [
    {
        vertical: 'accommodation',
        slug: 'owner-premium',
        entitlement: { key: 'whatsapp_assistant_access' },
        limit: { key: 'max_whatsapp_interactions_per_month', value: 300 }
    },
    {
        vertical: 'venue',
        slug: 'venue-premium',
        entitlement: { key: 'whatsapp_assistant_access' },
        limit: { key: 'max_whatsapp_interactions_per_month', value: 300 }
    },
    {
        vertical: 'experience',
        slug: 'experience-premium',
        entitlement: { key: 'whatsapp_assistant_access' },
        limit: { key: 'max_whatsapp_interactions_per_month', value: 300 }
    }
] as const;

/**
 * HOS-2783 (owner decision, 2026-12-06): the trial plan of the accommodation, venue and
 * experience verticals carries `max_whatsapp_interactions_per_trial = 50` as an override
 * (DEC-TRIAL-001's second override). The key counts over the whole trial
 * (`trial_period`), never per month. With trials in three verticals a person has 150.
 * The value is catalog data, adjustable later without code (G7).
 *
 * Read by data-migration 0207, which inserts it into EVERY version of these trial plans:
 * the floor of a running trial points at an older trial-plan version
 * (`floorTrialPlanVersionId`) and the ratchet compares against it. Deliberately absent:
 * `tourist` and `partner` (no listings, no override list) and every sellable plan.
 */
export const PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS = [
    {
        vertical: 'accommodation',
        slug: 'trial',
        limit: { key: 'max_whatsapp_interactions_per_trial', value: 50 }
    },
    {
        vertical: 'venue',
        slug: 'trial',
        limit: { key: 'max_whatsapp_interactions_per_trial', value: 50 }
    },
    {
        vertical: 'experience',
        slug: 'trial',
        limit: { key: 'max_whatsapp_interactions_per_trial', value: 50 }
    }
] as const;

/**
 * HOS-2709 (owner decision, 2026-11-29): reading a listing's WhatsApp number is open to
 * any signed-in account, so it stops being a paid perk. The two legacy WhatsApp
 * entitlement keys come off the marketed Tourist VIP version. Read by data-migration
 * 0205, which publishes a new Tourist VIP version without them.
 *
 * The key DEFINITIONS stay (`CAN_CONTACT_WHATSAPP_DISPLAY` and `_DIRECT`, historic
 * versions and live subscriptions still reference them); no code reads them to decide
 * contact access any more.
 */
export const TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS = [
    'can_contact_whatsapp_display',
    'can_contact_whatsapp_direct'
] as const;

/** HOS-2709: the marketed plan that publishes a version without the retired WhatsApp keys. */
export const PRODUCTION_PLAN_NEXT_VERSION_WHATSAPP_PERK_REMOVALS = [
    { vertical: 'tourist', slug: 'tourist-vip' }
] as const;

/**
 * HOS-2033 (owner decision, 2026-11-04): the Professional and Premium plans of the
 * accommodation vertical carry the own-MP4 upload entitlement. Read by data-migration
 * 0208, which grants `can_upload_accommodation_video` to EVERY version of these plans
 * through the bounded additive-grant lane, so live subscribers (pinned to their
 * version) receive it too. Basico gets it through the add-on; the trial plans
 * (`trial`, `pre-trial`) are deliberately absent (owner decision 2026-12-06).
 */
export const PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS = [
    { vertical: 'accommodation', slug: 'owner-pro' },
    { vertical: 'accommodation', slug: 'owner-premium' }
] as const;

/**
 * HOS-3066 (owner decision, 2026-12-15): the three listing verticals work alike, so the
 * Professional and Premium plans of the venue and experience verticals carry the own-MP4
 * upload entitlement of THEIR vertical, as accommodation's do (HOS-2033). Read by
 * data-migration 0220, which grants each key to EVERY version of its plans through the
 * bounded additive-grant lane, so live subscribers (pinned to their version) receive it
 * too. Basico gets it through the `<vertical>-video-upload` add-on; the trial plans are
 * deliberately absent, as for accommodation.
 */
export const PRODUCTION_PLAN_LISTING_VIDEO_UPLOAD_GRANTS = [
    { vertical: 'venue', slug: 'venue-pro', key: 'can_upload_venue_video' },
    { vertical: 'venue', slug: 'venue-premium', key: 'can_upload_venue_video' },
    { vertical: 'experience', slug: 'experience-pro', key: 'can_upload_experience_video' },
    { vertical: 'experience', slug: 'experience-premium', key: 'can_upload_experience_video' }
] as const;

/**
 * HOS-2938 (owner decision, 2026-12-09): advanced statistics are a Premium perk in every
 * listing vertical. Accommodation Premium already carries `view_advanced_stats` in the V2.4b
 * baseline; this list adds the venue and experience Premium plans. Read by data-migration
 * 0212, which grants the key to EVERY version of these plans through the bounded
 * additive-grant lane, so live subscribers (pinned to their version) receive it too. Basico
 * and Pro get it through the `advanced-stats-<vertical>` add-ons; the trial plans are absent.
 */
export const PRODUCTION_PLAN_ADVANCED_STATS_GRANTS = [
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;

/**
 * HOS-3048 (owner decision, 2026-12-16): the three listing verticals work alike, so the
 * verification badge (`has_verification_badge`) that Premium carries for accommodation in the
 * V2.4b baseline also belongs to the Premium plans of venue and experience. Read by
 * data-migration 0228, which grants the key to EVERY version of these plans through the
 * bounded additive-grant lane, so live subscribers (pinned to their version) receive it too.
 * Basico, Pro and the trial plans are absent, as for accommodation.
 */
export const PRODUCTION_PLAN_VERIFICATION_BADGE_GRANTS = [
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;

/**
 * HOS-2707 (owner decision, 2026-11-29): answering reviews (`respond_reviews`) extends from
 * accommodation to Comer y salir and Experiencias, "en los tres planes". Accommodation
 * carries the key in the 0144 baseline; this list adds the Basico, Pro and Premium plans of
 * venue and experience. Read by data-migration 0218, which grants the key to EVERY version
 * of these plans through the bounded additive-grant lane, so live subscribers (pinned to
 * their version) receive it too. Deliberately absent: the `trial` and `floor` plans, like
 * the accommodation trial plan, which never carried the key.
 */
export const PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS = [
    { vertical: 'venue', slug: 'venue-basico' },
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'experience', slug: 'experience-basico' },
    { vertical: 'experience', slug: 'experience-pro' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;

/**
 * HOS-2961 (owner decision, 2026-12-10): the free tourist («Turista Gratis», the
 * tourist `floor` plan) compares accommodations, up to two at a time; Tourist VIP
 * keeps five. Read by data-migration 0214, which publishes a new floor version that
 * copies the current one plus these rows.
 *
 * A new version and not the additive-grant lane: nobody is pinned to a floor version
 * (the BASE source reads the floor's CURRENT version, `trial-and-base-sources.ts`),
 * so publishing reaches every free tourist at once, and the publication goes through
 * the same validation as the admin panel (G-R3 and the Tourist floor DO list,
 * `TOURIST_FLOOR_EXCEPTION`), which lists these two keys with these values.
 */
export const PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT = {
    vertical: 'tourist',
    slug: 'floor',
    entitlement: { key: 'can_compare_accommodations' },
    limit: { key: 'max_compare_items', value: 2 }
} as const;

/**
 * HOS-2730 (owner decision, 2026-11-30): the AI listing-chat quota of the venue and experience
 * Basic and Pro plans equals accommodation's (Basic 50, Pro 250; Premium already carries 1.250
 * everywhere). Read by data-migration 0225, which publishes a new version of each plan that
 * copies the current one with the `ai_chat` entitlement quota and the vertical's chat limit
 * raised, and re-anchors the live subscriptions pinned to older versions. The migration never
 * lowers a value that is already at or above the target. `trialQuota` is 50 on every rank, the
 * catalog convention (accommodation: 50 on Basic, Pro and Premium); the trial reads the Basic
 * limit row, so it follows by itself.
 */
export const PRODUCTION_PLAN_AI_CHAT_QUOTA_RAISES = [
    {
        vertical: 'venue',
        slug: 'venue-basico',
        entitlement: { key: 'ai_chat', planQuota: 50, trialQuota: 50 },
        limit: { key: 'max_ai_chat_venue_per_month', value: 50 }
    },
    {
        vertical: 'venue',
        slug: 'venue-pro',
        entitlement: { key: 'ai_chat', planQuota: 250, trialQuota: 50 },
        limit: { key: 'max_ai_chat_venue_per_month', value: 250 }
    },
    {
        vertical: 'experience',
        slug: 'experience-basico',
        entitlement: { key: 'ai_chat', planQuota: 50, trialQuota: 50 },
        limit: { key: 'max_ai_chat_experience_per_month', value: 50 }
    },
    {
        vertical: 'experience',
        slug: 'experience-pro',
        entitlement: { key: 'ai_chat', planQuota: 250, trialQuota: 50 },
        limit: { key: 'max_ai_chat_experience_per_month', value: 250 }
    }
] as const;

/**
 * HOS-2729 (owner decision, 2026-11-30): the formatted (rich) description is a Professional
 * and Premium perk in the three verticals, with accommodation as the base. Accommodation
 * carries `can_use_rich_description` on Pro and Premium in the 0144 baseline; venue and
 * experience carried it nowhere and published their formatted text on every plan. The
 * `basicInfo.richDescription` trait of the listing catalog now gates it, and this list grants
 * the key to the Pro and Premium plans of both verticals. Read by data-migration 0226, which
 * grants it to EVERY version of these plans through the bounded additive-grant lane, so live
 * subscribers (pinned to their version) keep it. Basico and the trial plans are deliberately
 * absent (the trial takes Premium's entitlements by derivation), as for accommodation.
 */
export const PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS = [
    { vertical: 'venue', slug: 'venue-pro', key: 'can_use_rich_description' },
    { vertical: 'venue', slug: 'venue-premium', key: 'can_use_rich_description' },
    { vertical: 'experience', slug: 'experience-pro', key: 'can_use_rich_description' },
    { vertical: 'experience', slug: 'experience-premium', key: 'can_use_rich_description' }
] as const;

/**
 * Sentinel the catalog uses for "no cap" on a limit (accommodation Premium and the venue
 * plans of HOS-2282 already store it for `max_active_promotions`).
 */
export const UNLIMITED_LIMIT_VALUE = 2147483647;

/**
 * HOS-2705 (owner decision, 2026-12-16): promotions on Comer y salir and Experiencias, with
 * the accommodation quota: 2 active promotions on Basico, 5 on Pro, unlimited on Premium.
 * Each entry grants the boolean `create_promotions` entitlement plus the
 * `max_active_promotions` limit of the plan.
 *
 * Read by data-migration 0223, which grants both keys to EVERY version of these plans
 * through the bounded additive-grant lane, so live subscribers (pinned to their version)
 * receive them too. `venue-pro` and `venue-premium` are deliberately absent: HOS-2282
 * (data-migration 0187) already granted them 5 and unlimited. The trial and floor plans
 * are absent too: the trial derives its entitlements from Premium (`trial-ratchet.ts`).
 */
export const PRODUCTION_PLAN_PROMOTIONS_GRANTS = [
    {
        vertical: 'venue',
        slug: 'venue-basico',
        limit: { key: 'max_active_promotions', value: 2 }
    },
    {
        vertical: 'experience',
        slug: 'experience-basico',
        limit: { key: 'max_active_promotions', value: 2 }
    },
    {
        vertical: 'experience',
        slug: 'experience-pro',
        limit: { key: 'max_active_promotions', value: 5 }
    },
    {
        vertical: 'experience',
        slug: 'experience-premium',
        limit: { key: 'max_active_promotions', value: UNLIMITED_LIMIT_VALUE }
    }
] as const;

/**
 * HOS-2705, the free / VIP model of HOS-2589 on experiences: every sellable experience plan
 * may publish «Solo VIP» promotions on day one, like the accommodation and venue plans do
 * (`PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_GRANTS`, D-4). Without the key the hourly pause
 * sweep (D-8) would pause every «Solo VIP» experience promotion. Read by data-migration
 * 0223, which grants it to EVERY version of these plans. Kept apart from the 0191 list on
 * purpose: a migration that already ran in a live environment still runs for real on a fresh
 * database, so extending the old list would make the OLD migration publish it too.
 */
export const PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS = [
    { vertical: 'experience', slug: 'experience-basico' },
    { vertical: 'experience', slug: 'experience-pro' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;
