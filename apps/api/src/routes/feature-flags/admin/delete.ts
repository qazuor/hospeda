import {
    FeatureFlagDeleteQuerySchema,
    FeatureFlagDeleteResponseSchema,
    FeatureFlagIdSchema,
    PermissionEnum
} from '@repo/schemas';
import { FeatureFlagService } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory-tiered';

const featureFlagService = new FeatureFlagService();

export const adminDeleteFeatureFlagRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}',
    summary: 'Delete a feature flag (admin)',
    description: 'Deletes a feature flag. The optional `reason` stays in its history.',
    tags: ['Feature Flags'],
    requiredPermissions: [PermissionEnum.FEATURE_FLAG_MANAGE],
    requestParams: { id: FeatureFlagIdSchema },
    requestQuery: FeatureFlagDeleteQuerySchema.shape,
    responseSchema: FeatureFlagDeleteResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { reason } = FeatureFlagDeleteQuerySchema.parse(query ?? {});
        await featureFlagService.deleteFlag(actor, params.id as string, reason);
        return { success: true };
    }
});
