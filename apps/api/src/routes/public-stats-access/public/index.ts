/**
 * Detailed mode of the public stats page, behind a personal access token
 * (HOS-3217 F2 §6.12). Mounted at `/api/v1/public/stats-access`.
 *
 * - `POST /session` `{ token }` validates the token and counts the opening.
 * - `POST /query` `{ token, scope, from, to }` returns EXACT figures computed live
 *   from Umami and the DB.
 *
 * Security shape:
 * - The token travels in the POST body, never in the URL or a header, so it stays
 *   out of access logs and CORS/auth layers.
 * - The router is wrapped in `privateNoStoreMiddleware`: every answer, errors
 *   included, is `Cache-Control: private, no-store`, so nothing outlives a
 *   revocation. The prefix is also in `NO_CACHE_ENDPOINTS` (it shares the
 *   `/api/v1/public/stats` prefix of a cached family).
 * - An unknown, expired or revoked token answers one identical 404. A body that
 *   does not parse answers 400, before any token lookup. Umami down: 503.
 * - The handlers never log the body. A valid token opens these two endpoints and
 *   nothing else: it gives no session and no permission.
 */

import {
    PublicStatsAccessQueryRequestSchema,
    PublicStatsAccessSessionRequestSchema,
    PublicStatsAccessSessionResponseSchema,
    PublicStatsDetailResponseSchema
} from '@repo/schemas';
import { PublicStatsAccessLinkService, resolvePublicStatsRanges } from '@repo/service-core';
import { getLocalDateString } from '@repo/utils';
import type { Context } from 'hono';
import { getPublicStatsLiveService } from '../../../lib/public-stats-live.js';
import { privateNoStoreMiddleware } from '../../../middlewares/private-no-store.js';
import { createPerRouteRateLimitMiddleware } from '../../../middlewares/rate-limit.js';
import { createRouter } from '../../../utils/create-app.js';
import { apiLogger } from '../../../utils/logger.js';
import { createPublicRoute } from '../../../utils/route-factory.js';

const accessService = new PublicStatsAccessLinkService({ logger: apiLogger });

/**
 * Both endpoints share ONE bucket of 20 requests a minute per IP (AC-31). A fixed
 * `bucketKey` replaces the request path in the key: per-path buckets would give
 * `/session`, `/query` and `/query/` 20 each.
 */
const rateLimit = createPerRouteRateLimitMiddleware({
    requests: 20,
    windowMs: 60_000,
    bucketKey: 'stats-access'
});

/** POST /api/v1/public/stats-access/session */
export const publicStatsAccessSessionRoute = createPublicRoute({
    method: 'post',
    path: '/session',
    summary: 'Open a personal stats access link',
    description:
        'Validates the access token in the body and counts the opening. Any token that does not open the stats answers the same 404.',
    tags: ['Public Stats'],
    requestBody: PublicStatsAccessSessionRequestSchema,
    responseSchema: PublicStatsAccessSessionResponseSchema,
    successStatusCode: 200,
    handler: async (_ctx: Context, _params, body) => {
        const { token } = PublicStatsAccessSessionRequestSchema.parse(body);
        const session = await accessService.openSession({ token });
        const now = new Date();
        return {
            label: session.label,
            expiresAt: session.expiresAt.toISOString(),
            today: getLocalDateString({ instant: now }),
            ranges: [...resolvePublicStatsRanges({ now }).ranges]
        };
    },
    options: { skipAuth: true, middlewares: [rateLimit] }
});

/** POST /api/v1/public/stats-access/query */
export const publicStatsAccessQueryRoute = createPublicRoute({
    method: 'post',
    path: '/query',
    summary: 'Read the live detailed stats with a personal access token',
    description:
        'Validates the access token in the body and returns exact figures of one scope and date range, computed live. Never cached.',
    tags: ['Public Stats'],
    requestBody: PublicStatsAccessQueryRequestSchema,
    responseSchema: PublicStatsDetailResponseSchema,
    successStatusCode: 200,
    handler: async (_ctx: Context, _params, body) => {
        const { token, scope, from, to } = PublicStatsAccessQueryRequestSchema.parse(body);
        // The token is checked FIRST: the live service (cache included) never sees it.
        await accessService.authorize({ token });
        return getPublicStatsLiveService().getDetail({ scope, from, to });
    },
    options: { skipAuth: true, middlewares: [rateLimit] }
});

const router = createRouter()
    // Token-bound answers: never stored by the API cache or an intermediary.
    .use('*', privateNoStoreMiddleware())
    .route('/', publicStatsAccessSessionRoute)
    .route('/', publicStatsAccessQueryRoute);

export { router as publicStatsAccessRoutes };
