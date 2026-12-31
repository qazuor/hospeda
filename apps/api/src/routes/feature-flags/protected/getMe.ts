import { FeatureFlagPublicResponseSchema } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { FeatureFlagService } from '@repo/service-core';
import { createProtectedRoute } from '../../../utils/route-factory-tiered';

const featureFlagService = new FeatureFlagService();

export const protectedGetFeatureFlagsMeRoute = createProtectedRoute({
    method: 'get',
    path: '/me',
    summary: 'Get evaluated feature flags for current user',
    description:
        'Returns every feature flag evaluated for the authenticated user, the ones that are off as false. User and role overrides apply unless the flag is global. Never exposes internals (user lists, roles).',
    tags: ['Feature Flags'],
    responseSchema: FeatureFlagPublicResponseSchema,
    handler: async (c) => {
        const actor: Actor = c.get('actor');
        // Per-user answer, and a cut must reach every client within a minute.
        c.header('Cache-Control', 'no-store');
        return featureFlagService.evaluateAll({
            context: { userId: actor.id, roles: [...actor.roles] }
        });
    },
    options: {}
});
