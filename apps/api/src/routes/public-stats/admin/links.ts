/**
 * Admin routes of the personal access links (HOS-3217 F2 §6.12).
 *
 * Mounted under `/api/v1/admin/public-stats`, all gated by
 * `ANALYTICS_TRACKING_MODE_MANAGE` (route and service):
 *
 * - `GET /links` list, newest first, with state and openings.
 * - `POST /links` create. The raw token is in the answer ONCE; only its hash is stored.
 * - `POST /links/{id}/revoke` revoke, effective at once. Unknown id: 404.
 */

import {
    PermissionEnum,
    PublicStatsAccessLinkCreatedSchema,
    PublicStatsAccessLinkCreateSchema,
    PublicStatsAccessLinkListSchema,
    PublicStatsAccessLinkSchema
} from '@repo/schemas';
import { PublicStatsAccessLinkService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor.js';
import { apiLogger } from '../../../utils/logger.js';
import { createAdminRoute } from '../../../utils/route-factory.js';

const service = new PublicStatsAccessLinkService({ logger: apiLogger });

/** GET /api/v1/admin/public-stats/links */
export const adminListAccessLinksRoute = createAdminRoute({
    method: 'get',
    path: '/links',
    summary: 'List the personal stats access links',
    description: 'Newest first, with state (active, expired, revoked) and opening counters.',
    tags: ['Public Stats'],
    requiredPermissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE],
    responseSchema: PublicStatsAccessLinkListSchema,
    handler: async (ctx: Context) => {
        const result = await service.list({ actor: getActorFromContext(ctx) });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        return result.data;
    }
});

/** POST /api/v1/admin/public-stats/links */
export const adminCreateAccessLinkRoute = createAdminRoute({
    method: 'post',
    path: '/links',
    summary: 'Create a personal stats access link',
    description:
        'Issues a link for a prospective client. The raw token is returned once and cannot be recovered.',
    tags: ['Public Stats'],
    requiredPermissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE],
    requestBody: PublicStatsAccessLinkCreateSchema,
    responseSchema: PublicStatsAccessLinkCreatedSchema,
    successStatusCode: 201,
    handler: async (ctx: Context, _params, body) => {
        const input = PublicStatsAccessLinkCreateSchema.parse(body);
        const result = await service.create({ actor: getActorFromContext(ctx), ...input });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        // The answer carries the only copy of the token: no intermediary may keep it.
        ctx.header('Cache-Control', 'private, no-store');
        return result.data;
    }
});

/** POST /api/v1/admin/public-stats/links/{id}/revoke */
export const adminRevokeAccessLinkRoute = createAdminRoute({
    method: 'post',
    path: '/links/{id}/revoke',
    summary: 'Revoke a personal stats access link',
    description: 'Takes effect immediately. Revoking twice is harmless.',
    tags: ['Public Stats'],
    requiredPermissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE],
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: PublicStatsAccessLinkSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params) => {
        const result = await service.revoke({
            actor: getActorFromContext(ctx),
            id: params.id as string
        });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        return result.data;
    }
});
