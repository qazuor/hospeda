/**
 * Public sales stats snapshot (HOS-3217 §6.7).
 *
 * Mounted at `/api/v1/public/stats-snapshot`.
 *
 * Serves the latest stored snapshot of one preset range, filtered and rounded
 * with the CURRENT admin config. The route reads only the DB: Umami is never
 * called on a page visit. The response carries no `updatedBy`, no config and no
 * exact value the config rounded.
 *
 * Freshness: `Cache-Control: public, max-age=30, s-maxage=30`, set only AFTER a
 * successful read so an error response never carries the `public` header. The
 * path is deliberately NOT in `PUBLIC_CACHE_ENDPOINTS` (global in-process TTL).
 *
 * Responses: 200 (`snapshotDate: null` while no snapshot exists), 400 for a bad
 * `range`, 429 for the rate limit, 500 when the DB cannot be read.
 */

import { PublicStatsPublicResponseSchema, PublicStatsRangeQuerySchema } from '@repo/schemas';
import { PublicStatsService } from '@repo/service-core';
import type { Context } from 'hono';
import { createRouter } from '../../../utils/create-app.js';
import { apiLogger } from '../../../utils/logger.js';
import { createPublicRoute } from '../../../utils/route-factory.js';

const service = new PublicStatsService({ logger: apiLogger });

/** The exact `Cache-Control` value every 200 carries. */
export const PUBLIC_STATS_CACHE_CONTROL = 'public, max-age=30, s-maxage=30';

/** GET /api/v1/public/stats-snapshot?range= */
export const publicGetStatsSnapshotRoute = createPublicRoute({
    method: 'get',
    path: '/',
    summary: 'Get the public sales stats snapshot',
    description:
        'Returns the latest stored snapshot of a preset range (yesterday, last7d, last30d, thisMonth, lastMonth, last12m, thisYear), with the metrics the owner chose to publish, rounded as configured. No authentication required. Cached 30 seconds.',
    tags: ['Public Stats'],
    requestQuery: PublicStatsRangeQuerySchema.shape,
    responseSchema: PublicStatsPublicResponseSchema,
    handler: async (ctx: Context, _params, _body, query) => {
        const { range } = PublicStatsRangeQuerySchema.parse(query);
        const view = await service.getPublicView({ range });
        ctx.header('Cache-Control', PUBLIC_STATS_CACHE_CONTROL);
        return view;
    },
    options: {
        skipAuth: true,
        customRateLimit: { requests: 100, windowMs: 60000 } // 100 req/min, like tracking-mode
    }
});

const router = createRouter();
router.route('/', publicGetStatsSnapshotRoute);

export { router as publicStatsSnapshotRoutes };
