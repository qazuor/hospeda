/**
 * Public secret iCal feed of one accommodation's manual blocks (HOS-2588).
 *
 * ```
 * GET /api/v1/public/calendar-exports/{token}.ics
 * ```
 *
 * The token in the path is the only credential; it starts no session. Every
 * miss (malformed, unknown, revoked, ownership changed, listing retired, no
 * entitlement) answers the same non-cacheable 404 (`apps/api/docs/error-contract.md`),
 * and that check runs BEFORE any `304`, so an old ETag never outlives a
 * revocation. A backend failure surfaces as a server error: it is never
 * rendered as an empty calendar.
 *
 * The router matches one opaque `{tokenFile}` segment and the handler strips
 * the literal `.ics` suffix: Hono does not match a literal suffix after a path
 * parameter. The path is redacted in every log sink through
 * `SECRET_PATH_ROUTE_TEMPLATES`.
 *
 * @module routes/calendar-export/public/feed
 */

import { entityNotFoundError } from '@repo/service-core';
import { z } from 'zod';
import { readCalendarExportFeed } from '../../../services/calendar-export/calendar-export.service';
import { createPublicRoute } from '../../../utils/route-factory';

/** The literal suffix of the feed file name. */
const FEED_SUFFIX = '.ics';

/** Revalidation without shared caches; the token makes the response private. */
const FEED_CACHE_CONTROL = 'private, no-cache';

/**
 * Edge directives: the feed is never stored by a CDN, whatever the browser
 * policy says. `Cache-Control` keeps `private, no-cache` plus the ETag for
 * revalidation; these two headers are read by Cloudflare and other CDNs.
 */
const EDGE_NO_STORE = {
    'CDN-Cache-Control': 'no-store',
    'Cloudflare-CDN-Cache-Control': 'no-store'
} as const;

/** Sets the edge no-store directives on a context (used before any throw). */
export function setEdgeNoStore(ctx: { header: (name: string, value: string) => void }): void {
    for (const [name, value] of Object.entries(EDGE_NO_STORE)) ctx.header(name, value);
}

/** Error and 304 responses are never stored by anyone. */
export const MISS_CACHE_CONTROL = 'private, no-store';

/**
 * Whether an `If-None-Match` header matches an ETag. Weak comparison per
 * RFC 9110 section 13.1.2, `*` matches any current representation.
 */
function matchesEtag({
    header,
    etag
}: {
    readonly header: string;
    readonly etag: string;
}): boolean {
    const strip = (value: string): string => value.trim().replace(/^W\//, '');
    return header
        .split(',')
        .map(strip)
        .some((candidate) => candidate === '*' || candidate === strip(etag));
}

/**
 * The collection path with no token segment. It never serves anything: it
 * answers the same non-cacheable 404 as a bad token, instead of the router's
 * generic route-not-found body that would tell a prober which paths exist.
 */
export const publicCalendarExportMissingTokenRoute = createPublicRoute({
    method: 'get',
    path: '/',
    summary: 'Calendar export feed without a token',
    description: 'Always answers 404, with the same body as an invalid token.',
    tags: ['Accommodations'],
    responseSchema: z.null(),
    handler: async (ctx): Promise<Response> => {
        ctx.header('Cache-Control', MISS_CACHE_CONTROL);
        setEdgeNoStore(ctx);
        ctx.header('Referrer-Policy', 'no-referrer');
        ctx.header('X-Robots-Tag', 'noindex, nofollow');
        throw entityNotFoundError({ entityName: 'Calendar' });
    },
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** Serve the `.ics` feed for a secret token. */
export const publicCalendarExportFeedRoute = createPublicRoute({
    method: 'get',
    path: '/{tokenFile}',
    summary: 'Secret iCal feed of an accommodation (manual blocks only)',
    description:
        'Returns the accommodation blocked dates as an iCalendar feed for the secret token in the ' +
        'path. Any invalid, revoked or ineligible token answers 404. Supports If-None-Match.',
    tags: ['Accommodations'],
    requestParams: { tokenFile: z.string() },
    responseSchema: z.null(),
    handler: async (ctx, params): Promise<Response> => {
        ctx.header('Cache-Control', MISS_CACHE_CONTROL);
        setEdgeNoStore(ctx);
        ctx.header('Referrer-Policy', 'no-referrer');
        ctx.header('X-Robots-Tag', 'noindex, nofollow');

        const tokenFile = String(params.tokenFile);
        if (!tokenFile.endsWith(FEED_SUFFIX)) throw entityNotFoundError({ entityName: 'Calendar' });
        const feed = await readCalendarExportFeed({
            token: tokenFile.slice(0, -FEED_SUFFIX.length)
        });
        if (feed.kind === 'not_found') throw entityNotFoundError({ entityName: 'Calendar' });

        const common = {
            ...EDGE_NO_STORE,
            ETag: feed.etag,
            'Referrer-Policy': 'no-referrer',
            'X-Robots-Tag': 'noindex, nofollow'
        };
        const ifNoneMatch = ctx.req.header('if-none-match');
        if (ifNoneMatch && matchesEtag({ header: ifNoneMatch, etag: feed.etag })) {
            return new Response(null, {
                status: 304,
                headers: { ...common, 'Cache-Control': FEED_CACHE_CONTROL }
            });
        }
        return new Response(feed.body, {
            status: 200,
            headers: {
                ...common,
                'Content-Type': 'text/calendar; charset=utf-8',
                'Content-Disposition': 'inline; filename="availability.ics"',
                'Cache-Control': FEED_CACHE_CONTROL
            }
        });
    },
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});
