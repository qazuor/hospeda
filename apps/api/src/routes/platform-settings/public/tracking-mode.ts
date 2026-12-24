/**
 * Public analytics tracking mode (HOS-3216 §6.3).
 *
 * Mounted at `/api/v1/public/tracking-mode`.
 *
 * The web asks this endpoint, client-side only, who it may measure with Umami:
 * `consent` (only visitors who accepted the analytics cookie category) or `all`.
 * The body is exactly `{ mode }`: no `updatedAt`, no `updatedBy`. No SSR page
 * reads it (the pages must stay session-blind).
 *
 * Freshness: `Cache-Control: public, max-age=30, s-maxage=30`. The worst case
 * after a change is 30 s at the edge plus 30 s in the browser. The path is
 * deliberately NOT in `PUBLIC_CACHE_ENDPOINTS`: the in-process cache uses a
 * global TTL that is not bound to 60 s (a guard test enforces it).
 *
 * Errors: a DB read error propagates (500 with the standard error body). The
 * header is set only AFTER the read succeeds, so an error response never carries
 * the `public` cache header. The web falls back to `consent` on any non-200.
 */

import { PublicTrackingModeResponseSchema } from '@repo/schemas';
import { PlatformSettingsService } from '@repo/service-core';
import type { Context } from 'hono';
import { createRouter } from '../../../utils/create-app.js';
import { apiLogger } from '../../../utils/logger.js';
import { createPublicRoute } from '../../../utils/route-factory.js';

const service = new PlatformSettingsService({ logger: apiLogger });

/** The exact `Cache-Control` value every 200 carries. */
export const TRACKING_MODE_CACHE_CONTROL = 'public, max-age=30, s-maxage=30';

/**
 * GET /api/v1/public/tracking-mode
 *
 * Responses:
 *   200 — `{ mode }`. `consent` when the key was never written or its stored
 *         value fails the schema.
 *   429 — rate limit.
 *   500 — the platform setting could not be read.
 */
export const publicGetTrackingModeRoute = createPublicRoute({
    method: 'get',
    path: '/',
    summary: 'Get the web analytics tracking mode',
    description:
        'Returns who the public web measures with Umami: consent (only visitors who accepted analytics cookies) or all. No authentication required. Cached 30 seconds.',
    tags: ['Platform Settings'],
    responseSchema: PublicTrackingModeResponseSchema,
    handler: async (ctx: Context) => {
        const mode = await service.getTrackingMode();
        ctx.header('Cache-Control', TRACKING_MODE_CACHE_CONTROL);
        return { mode };
    },
    options: {
        skipAuth: true,
        customRateLimit: { requests: 100, windowMs: 60000 } // 100 req/min, like session-recording
    }
});

const router = createRouter();
router.route('/', publicGetTrackingModeRoute);

export { router as publicTrackingModeRoutes };
