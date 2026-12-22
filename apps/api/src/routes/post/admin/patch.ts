/**
 * Admin patch post endpoint
 * Allows admins to partially update any post
 */
import { PermissionEnum, PostAdminSchema, PostIdSchema, PostPatchInputSchema } from '@repo/schemas';
import { PostService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { prepareStaffSeoI18nPairs } from '../../../services/translation/staff-seo-i18n-pairs';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { transformApiInputToDomain } from '../../../utils/openapi-schema';
import { createAdminRoute } from '../../../utils/route-factory';

const postService = new PostService({ logger: apiLogger });

/**
 * PATCH /api/v1/admin/posts/:id
 * Partial update post - Admin endpoint
 */
export const adminPatchPostRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}',
    summary: 'Partial update post (admin)',
    description: 'Updates specific fields of any post. Admin only.',
    tags: ['Posts'],
    requiredPermissions: [PermissionEnum.POST_UPDATE],
    requestParams: { id: PostIdSchema },
    requestBody: PostPatchInputSchema,
    responseSchema: PostAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const domainInput = transformApiInputToDomain(body);

        // HOS-3199: a SeoEditor `seoI18n` edit is recorded as MANUAL pairs.
        const seoPairs = await prepareStaffSeoI18nPairs({
            entityType: 'post',
            entityId: id,
            body
        });
        const result = await postService.update(actor, id, domainInput as never);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const { entity } = await seoPairs.apply({ updated: result.data });
        return entity;
    },
    options: {
        customRateLimit: { requests: 20, windowMs: 60000 }
    }
});
