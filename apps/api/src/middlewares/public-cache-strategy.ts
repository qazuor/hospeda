/**
 * @module middlewares/public-cache-strategy
 *
 * Declares, for EVERY family in `PUBLIC_CACHE_ENDPOINTS`, whether a write evicts
 * its cached responses or whether the TTL alone is enough (HOS-2002). The
 * decision table is the single source of truth; the guard test
 * (`test/middlewares/public-cache-strategy.guard.test.ts`) fails when a cached
 * family has no declared strategy or an `evict-on-write` family has no writer
 * wired to it.
 *
 * Reminder: the cache is in memory and per process. Eviction only reaches the
 * process that served the write; with more than one instance the TTL decides.
 */
import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../types';
import { ACCOMMODATION_CACHE_INVALIDATION_PREFIXES } from './accommodation-cache-invalidation';
import type { PUBLIC_CACHE_ENDPOINTS } from './cache.constants';
import { EVENT_ORGANIZER_CACHE_INVALIDATION_PREFIXES } from './event-organizer-cache-invalidation';
import { PARTNER_CACHE_INVALIDATION_PREFIXES } from './partner-cache-invalidation';
import { createPublicCacheInvalidationMiddleware } from './public-cache-invalidation';

/** A cached public family (an entry of `PUBLIC_CACHE_ENDPOINTS`). */
export type PublicCacheFamily = (typeof PUBLIC_CACHE_ENDPOINTS)[number];

/** Strategy declared for one cached family. */
export type PublicCacheStrategy =
    | { readonly strategy: 'evict-on-write'; readonly reason: string }
    | { readonly strategy: 'ttl'; readonly reason: string };

/**
 * Decision table. The `Record` type makes a family without an entry a compile
 * error; the guard test repeats the check at runtime and for evict families.
 */
export const PUBLIC_CACHE_STRATEGIES: Readonly<Record<PublicCacheFamily, PublicCacheStrategy>> = {
    '/api/v1/public/authors': {
        strategy: 'evict-on-write',
        reason: 'Author cards come from user rows; admin/profile edits change name and avatar.'
    },
    '/api/v1/public/accommodations': {
        strategy: 'evict-on-write',
        reason: 'Owners edit listings (and their FAQs, media, reviews); also embeds amenities, features, destination and promotion presence.'
    },
    '/api/v1/public/destinations': {
        strategy: 'evict-on-write',
        reason: 'Embeds attractions and points of interest; also lists accommodations.'
    },
    '/api/v1/public/events': {
        strategy: 'evict-on-write',
        reason: 'Embeds the organizer and the location.'
    },
    '/api/v1/public/posts': {
        strategy: 'evict-on-write',
        reason: 'Editors publish and edit posts, tags and sponsors.'
    },
    '/api/v1/public/amenities': {
        strategy: 'evict-on-write',
        reason: 'Catalog edited by admins.'
    },
    '/api/v1/public/features': {
        strategy: 'evict-on-write',
        reason: 'Catalog edited by admins.'
    },
    '/api/v1/public/attractions': {
        strategy: 'evict-on-write',
        reason: 'Catalog edited by admins.'
    },
    '/api/v1/public/partners': {
        strategy: 'evict-on-write',
        reason: 'HOS-294/HOS-2368: moderation, self-service and partner-type writes.'
    },
    '/api/v1/public/event-locations': {
        strategy: 'evict-on-write',
        reason: 'Catalog edited by admins and organizers.'
    },
    '/api/v1/public/event-organizers': {
        strategy: 'evict-on-write',
        reason: 'HOS-1983: organizer edits.'
    },
    '/api/v1/public/exchange-rates': {
        strategy: 'evict-on-write',
        reason: 'Admin overrides must show at once. Automatic cron refreshes rely on the TTL.'
    },
    '/api/v1/public/posts/tags': {
        strategy: 'evict-on-write',
        reason: 'Evicted by the posts rule: the /public/posts prefix also matches this path.'
    },
    '/api/v1/public/stats': {
        strategy: 'ttl',
        reason: 'Aggregate counters with no single writer; a short staleness is harmless.'
    },
    '/api/v1/public/testimonials': {
        strategy: 'ttl',
        reason: 'No write route in the API; content changes through seeds and migrations.'
    },
    '/health': {
        strategy: 'ttl',
        reason: 'Liveness probe; no writer.'
    }
};

/**
 * One write rule: successful non-GET requests under `writeMountPaths` evict
 * every cached response whose path starts with one of `evictPrefixes`.
 */
export interface PublicCacheWriteRule {
    readonly writeMountPaths: readonly string[];
    readonly evictPrefixes: readonly string[];
    /**
     * Exact request paths under the mounts that are NOT public-data writes: reads sent
     * as POST (a get-by-ids `/batch`) and per-user settings that never reach a public
     * payload. Declared only for endpoints that exist.
     */
    readonly readOnlyPaths?: readonly string[];
}

/**
 * Catalog write rules added by HOS-2002. Accommodation, partner and event
 * organizer rules keep their own modules (HOS-2063, HOS-2368, HOS-1983).
 */
export const PUBLIC_CACHE_WRITE_RULES: readonly PublicCacheWriteRule[] = [
    {
        writeMountPaths: ['/api/v1/admin/destinations', '/api/v1/protected/destinations'],
        evictPrefixes: [
            '/api/v1/public/destinations',
            '/api/v1/public/accommodations',
            '/api/v1/public/venues',
            '/api/v1/public/experiences'
        ],
        readOnlyPaths: ['/api/v1/admin/destinations/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/attractions', '/api/v1/protected/attractions'],
        evictPrefixes: ['/api/v1/public/attractions', '/api/v1/public/destinations'],
        readOnlyPaths: ['/api/v1/admin/attractions/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/points-of-interest', '/api/v1/admin/poi-categories'],
        evictPrefixes: [
            '/api/v1/public/destinations',
            '/api/v1/public/venues',
            '/api/v1/public/experiences'
        ],
        readOnlyPaths: ['/api/v1/admin/points-of-interest/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/venues', '/api/v1/protected/venues'],
        evictPrefixes: ['/api/v1/public/venues'],
        readOnlyPaths: ['/api/v1/admin/venues/batch', '/api/v1/protected/venues/compare']
    },
    {
        writeMountPaths: ['/api/v1/admin/experiences', '/api/v1/protected/experiences'],
        evictPrefixes: ['/api/v1/public/experiences'],
        readOnlyPaths: ['/api/v1/admin/experiences/batch', '/api/v1/protected/experiences/compare']
    },
    {
        writeMountPaths: ['/api/v1/admin/events', '/api/v1/protected/events'],
        // Publishing or unpublishing content changes who is an eligible public author.
        evictPrefixes: ['/api/v1/public/events', '/api/v1/public/authors'],
        readOnlyPaths: ['/api/v1/admin/events/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/event-locations', '/api/v1/protected/event-locations'],
        evictPrefixes: ['/api/v1/public/event-locations', '/api/v1/public/events']
    },
    {
        writeMountPaths: [
            '/api/v1/admin/posts',
            '/api/v1/protected/posts',
            '/api/v1/admin/post-sponsors'
        ],
        // Publishing or unpublishing content changes who is an eligible public author.
        evictPrefixes: ['/api/v1/public/posts', '/api/v1/public/authors'],
        readOnlyPaths: ['/api/v1/admin/posts/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/amenities', '/api/v1/protected/amenities'],
        evictPrefixes: ['/api/v1/public/amenities', '/api/v1/public/accommodations'],
        readOnlyPaths: ['/api/v1/admin/amenities/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/features', '/api/v1/protected/features'],
        evictPrefixes: ['/api/v1/public/features', '/api/v1/public/accommodations'],
        readOnlyPaths: ['/api/v1/admin/features/batch']
    },
    {
        writeMountPaths: ['/api/v1/admin/owner-promotions', '/api/v1/protected/owner-promotions'],
        evictPrefixes: ['/api/v1/public/accommodations']
    },
    {
        writeMountPaths: ['/api/v1/admin/exchange-rates'],
        evictPrefixes: ['/api/v1/public/exchange-rates']
    },
    {
        // Moderating a comment changes the public thread of its post or event.
        writeMountPaths: ['/api/v1/admin/comments', '/api/v1/protected/comments'],
        evictPrefixes: ['/api/v1/public/posts', '/api/v1/public/events']
    },
    {
        // Public author data (name, avatar). Profile completion is the only
        // /protected/profile write that changes it: push-token registration and
        // password steps do not, and neither do the /me/* per-user settings.
        writeMountPaths: [
            '/api/v1/admin/users',
            '/api/v1/protected/users',
            '/api/v1/protected/profile/complete'
        ],
        evictPrefixes: ['/api/v1/public/authors'],
        readOnlyPaths: [
            '/api/v1/admin/users/batch',
            '/api/v1/protected/users/me/newsletter/toggle',
            '/api/v1/protected/users/me/whats-new-seen',
            '/api/v1/protected/users/me/tour-progress'
        ]
    }
];

/**
 * Every prefix some write is wired to evict, across the catalog rules and the
 * three dedicated modules. Used by the guard test.
 */
export const ALL_EVICTED_PREFIXES: readonly string[] = [
    ...PUBLIC_CACHE_WRITE_RULES.flatMap((rule) => rule.evictPrefixes),
    ...ACCOMMODATION_CACHE_INVALIDATION_PREFIXES,
    ...PARTNER_CACHE_INVALIDATION_PREFIXES,
    ...EVENT_ORGANIZER_CACHE_INVALIDATION_PREFIXES
];

/**
 * Mounts the catalog invalidation rules. Must be called BEFORE the routers
 * under the write mount paths are registered.
 *
 * @param params.app - App (or router) exposing Hono's `use`.
 */
export function mountPublicCacheWriteRules({
    app
}: {
    readonly app: { use: (path: string, handler: MiddlewareHandler<AppBindings>) => unknown };
}): void {
    for (const rule of PUBLIC_CACHE_WRITE_RULES) {
        const middleware = createPublicCacheInvalidationMiddleware({
            pathPrefixes: rule.evictPrefixes,
            excludePaths: rule.readOnlyPaths ?? []
        });
        for (const mountPath of rule.writeMountPaths) {
            app.use(`${mountPath}/*`, middleware);
        }
    }
}
