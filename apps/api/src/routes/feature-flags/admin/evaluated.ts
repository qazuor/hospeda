import { FeatureFlagPublicResponseSchema, PermissionEnum } from '@repo/schemas';
import { FeatureFlagService } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory-tiered';

const featureFlagService = new FeatureFlagService();

/** GET /evaluated: which features the panel must show to whoever is signed in. */
export const adminGetEvaluatedFeatureFlagsRoute = createAdminRoute({
    method: 'get',
    path: '/evaluated',
    summary: 'Get evaluated feature flags for the admin panel',
    description:
        'Returns every feature flag evaluated for the signed-in operator, the ones that are off as false. Needs panel access only, not the permission to manage flags. Never exposes internals (user lists, roles).',
    tags: ['Feature Flags'],
    requiredPermissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
    responseSchema: FeatureFlagPublicResponseSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        // Per-user answer, and a cut must reach every panel within a minute.
        ctx.header('Cache-Control', 'no-store');
        return featureFlagService.evaluateAll({
            context: { userId: actor.id, roles: [...actor.roles] }
        });
    }
});
