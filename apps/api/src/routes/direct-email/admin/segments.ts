/**
 * Admin direct email group routes (HOS-3820), mounted at `/api/v1/admin/direct-emails`.
 *
 * Both are reads behind `DIRECT_EMAIL_VIEW`. The audience is personal data that changes at any
 * moment, so neither answer is ever stored by a cache.
 *
 * @module routes/direct-email/admin/segments
 */

import {
    DirectEmailAudiencePreviewSchema,
    DirectEmailSegmentListSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getDirectEmailAudienceService, unwrapDirectEmailResult } from '../_singletons';

/** GET /segments: the fixed list of groups. */
export const adminListDirectEmailSegmentsRoute = createAdminRoute({
    method: 'get',
    path: '/segments',
    summary: 'List direct email groups (admin)',
    description: 'Returns the fixed list of groups a direct email can be sent to.',
    tags: ['Direct emails'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    responseSchema: DirectEmailSegmentListSchema,
    handler: async (ctx) => {
        ctx.header('Cache-Control', 'no-store');
        return unwrapDirectEmailResult(
            await getDirectEmailAudienceService().listSegments(getActorFromContext(ctx))
        );
    }
});

/** GET /segments/{key}/audience: how many people a group send would reach, and a sample. */
export const adminPreviewDirectEmailAudienceRoute = createAdminRoute({
    method: 'get',
    path: '/segments/{key}/audience',
    summary: 'Preview direct email group audience (admin)',
    description:
        'Returns how many people of a group would get the email, up to 10 of them, and how many are left out by each reason. Never the whole list.',
    tags: ['Direct emails'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    // Not the enum: an unknown group answers 404, not 400.
    requestParams: { key: z.string().min(1) },
    responseSchema: DirectEmailAudiencePreviewSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'no-store');
        return unwrapDirectEmailResult(
            await getDirectEmailAudienceService().previewAudience(getActorFromContext(ctx), {
                segment: params.key as string
            })
        );
    }
});
