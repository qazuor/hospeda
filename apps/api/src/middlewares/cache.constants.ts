/**
 * Cache and compression endpoint classification constants.
 *
 * These path prefixes are part of the API surface contract — they are code,
 * not configuration. Operators do not (and should not) tune them via env vars.
 * Changing the cacheability of an endpoint is an architectural decision that
 * goes through code review, not deploy-time configuration.
 */

import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';

/** Cache only the guest-only discovery reads, not the other listing endpoints. */
export const PUBLIC_LISTING_DISCOVERY_PATH =
    /^\/api\/v1\/public\/(?:venues|experiences)\/(?:[^/]+\/(?:similar|nearby-pois)|destination\/[^/]+\/top-rated)\/?$/;

/**
 * Path prefixes served from the API's in-process response cache under a key with
 * no actor in it. Used for read-only endpoints with no per-user data.
 * (Being listed does not make a response CDN-cacheable: the cache middleware
 * emits no `Cache-Control`; the one route that sets `public` does so itself.)
 *
 * Staleness strategy (HOS-2002): each family is either evicted by the writes that
 * change what it returns ("evict-on-write") or left to the TTL ("ttl"). The
 * decision table, with the reason per family and the write rules that evict, is
 * `PUBLIC_CACHE_STRATEGIES` / `PUBLIC_CACHE_WRITE_RULES` in
 * `./public-cache-strategy.ts`; a guard test fails when a family listed here has
 * no declared strategy. The cache is per process, so eviction does not reach
 * other instances: there the TTL is what bounds staleness.
 */
export const PUBLIC_CACHE_ENDPOINTS = [
    '/api/v1/public/authors',
    '/api/v1/public/accommodations',
    '/api/v1/public/destinations',
    '/api/v1/public/events',
    '/api/v1/public/posts',
    '/api/v1/public/amenities',
    '/api/v1/public/features',
    '/api/v1/public/attractions',
    // HOS-294 T-008. Partner surfaces are actor-blind; moderation writes and
    // effective-set invalidation evict them after the relevant commits.
    '/api/v1/public/partners',
    '/api/v1/public/event-locations',
    '/api/v1/public/event-organizers',
    '/api/v1/public/exchange-rates',
    '/api/v1/public/posts/tags',
    '/api/v1/public/stats',
    '/api/v1/public/testimonials',
    '/health'
] as const;

/**
 * Path prefixes cached in-process for ANONYMOUS callers only, in a separate
 * `private:` keyspace. A request carrying credentials bypasses the cache
 * entirely (HOS-1923), so per-user answers are never stored here.
 */
export const PRIVATE_CACHE_ENDPOINTS = [
    '/api/v1/public/users',
    '/api/v1/public/user-bookmarks'
] as const;

/**
 * Path prefixes that must always hit the origin (no-store).
 * Diagnostics, docs, webhooks, admin metrics, and Better Auth (cookie-bound).
 */
export const NO_CACHE_ENDPOINTS = [
    '/health/db',
    '/docs',
    '/api/v1/webhooks',
    // Reads bound to a bearer token in the URL (guest thread, verification): a cached
    // answer would outlive the token's revocation or expiry (HOS-2779).
    '/api/v1/public/conversations',
    '/api/v1/admin/metrics',
    // HOS-3217: the public stats snapshot honours the admin's visibility config within 60 s.
    // It shares the `/api/v1/public/stats` prefix (home counters, cached) and
    // `generateCacheKey` matches with a loose `startsWith`, so without this entry a metric
    // hidden in the admin could keep being served from the home-stats slot. NO_CACHE is
    // evaluated first. Follow-up: segment-aware prefix matching in `generateCacheKey`.
    '/api/v1/public/stats-snapshot',
    // HOS-3217 F2: token-bound live stats. Same `/api/v1/public/stats` prefix trap, and a
    // cached answer would outlive the token's revocation or expiry.
    '/api/v1/public/stats-access',
    // Both Better Auth instances are cookie-bound (HOS-2766).
    WEB_AUTH_BASE_PATH,
    ADMIN_AUTH_BASE_PATH
] as const;

/**
 * Path prefixes that bypass response compression.
 * Useful for health checks where overhead matters more than bytes saved.
 */
export const COMPRESSION_EXCLUDE_ENDPOINTS = ['/health/db', '/docs'] as const;
