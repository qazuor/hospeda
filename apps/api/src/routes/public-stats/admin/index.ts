/**
 * Admin routes of the public sales stats page (HOS-3217 §6.8).
 *
 * Mounted at `/api/v1/admin/public-stats`. Both routes need
 * `ANALYTICS_TRACKING_MODE_MANAGE` (checked by the route and again by the
 * service, which is what stops a recorder-only admin).
 *
 * - `GET /latest?range=` the RAW snapshot (exact values, never rounded).
 * - `POST /preview` the public view the given config WOULD produce, applying the
 *   same policy function the public endpoint uses. Nothing is saved.
 * - `GET|POST /links`, `POST /links/{id}/revoke`: personal access links (F2, see `links.ts`).
 */

import {
    PermissionEnum,
    PublicStatsLatestResponseSchema,
    PublicStatsPreviewRequestSchema,
    PublicStatsPublicResponseSchema,
    PublicStatsRangeQuerySchema
} from '@repo/schemas';
import { PublicStatsService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor.js';
import { createRouter } from '../../../utils/create-app.js';
import { apiLogger } from '../../../utils/logger.js';
import { createAdminRoute } from '../../../utils/route-factory.js';
import {
    adminCreateAccessLinkRoute,
    adminListAccessLinksRoute,
    adminRevokeAccessLinkRoute
} from './links.js';

const service = new PublicStatsService({ logger: apiLogger });

/** GET /api/v1/admin/public-stats/latest?range= */
export const adminGetPublicStatsLatestRoute = createAdminRoute({
    method: 'get',
    path: '/latest',
    summary: 'Get the raw public stats snapshot',
    description:
        'Returns the latest stored snapshot of a range with its exact values, so the admin can set visibility and minimums with the real numbers in view.',
    tags: ['Public Stats'],
    requiredPermissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE],
    requestQuery: PublicStatsRangeQuerySchema.shape,
    responseSchema: PublicStatsLatestResponseSchema,
    handler: async (ctx: Context, _params, _body, query) => {
        const { range } = PublicStatsRangeQuerySchema.parse(query);
        const result = await service.getLatest({ actor: getActorFromContext(ctx), range });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        return result.data;
    }
});

/** POST /api/v1/admin/public-stats/preview */
export const adminPreviewPublicStatsRoute = createAdminRoute({
    method: 'post',
    path: '/preview',
    summary: 'Preview the public stats view for a config',
    description:
        'Applies the given (unsaved) visibility config to the latest snapshot of a range and returns what the public page would show.',
    tags: ['Public Stats'],
    requiredPermissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE],
    requestBody: PublicStatsPreviewRequestSchema,
    responseSchema: PublicStatsPublicResponseSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, _params, body) => {
        const { config, range } = PublicStatsPreviewRequestSchema.parse(body);
        const result = await service.preview({ actor: getActorFromContext(ctx), config, range });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        return result.data;
    }
});

const router = createRouter();
router.route('/', adminGetPublicStatsLatestRoute);
router.route('/', adminPreviewPublicStatsRoute);
router.route('/', adminListAccessLinksRoute);
router.route('/', adminCreateAccessLinkRoute);
router.route('/', adminRevokeAccessLinkRoute);

export { router as adminPublicStatsRoutes };
