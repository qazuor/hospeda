import { FeatureFlagPublicResponseSchema } from '@repo/schemas';
import { FeatureFlagService } from '@repo/service-core';
import { createPublicRoute } from '../../../utils/route-factory-tiered';

const featureFlagService = new FeatureFlagService();

export const publicGetFeatureFlagsMeRoute = createPublicRoute({
    method: 'get',
    path: '/me',
    summary: 'Get evaluated feature flags for anonymous user',
    description:
        'Returns every feature flag evaluated without user context, the ones that are off as false. Never exposes internals (user lists, roles).',
    tags: ['Feature Flags'],
    responseSchema: FeatureFlagPublicResponseSchema,
    handler: async (c) => {
        // A cut must reach every client within a minute: nothing may store the answer.
        c.header('Cache-Control', 'no-store');
        return featureFlagService.evaluateAll({ context: {} });
    },
    options: {}
});
