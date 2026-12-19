/**
 * Promotion grants of the post-baseline catalog publications (HOS-2589 D-4 / M-4 and
 * HOS-2705). Split out of `next-version-entitlements.ts` to keep that file under the
 * line cap; it re-exports every name here, so existing imports are unchanged. Values and
 * the one-list-per-migration rule are those documented there.
 */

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

/**
 * HOS-2706 (owner decision 18/12, ratifying 30/11): «Solo VIP» promotions are included only
 * in Premium. Basico and Pro of the three verticals reach the key through the «Solo VIP»
 * add-on. Read by data-migration 0243, which publishes a new current version of each listed
 * plan without `vip_only_promotions` and re-anchors its live subscriptions immediately. The
 * historical grants above stay untouched: they describe 0191 and 0223 and still run first on
 * fresh databases. Premium plans keep the key; `create_promotions` stays on every plan.
 */
export const PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_REMOVALS = [
    { vertical: 'accommodation', slug: 'owner-basico' },
    { vertical: 'accommodation', slug: 'owner-pro' },
    { vertical: 'venue', slug: 'venue-basico' },
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'experience', slug: 'experience-basico' },
    { vertical: 'experience', slug: 'experience-pro' }
] as const;
