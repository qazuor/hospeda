import { FeatureFlagPublicResponseSchema } from '@repo/schemas';
import { FeatureFlagService } from '@repo/service-core';
import { createPublicRoute } from '../../../utils/route-factory-tiered';

const featureFlagService = new FeatureFlagService();

export const publicGetAllFlagsRoute = createPublicRoute({
    method: 'get',
    path: '/',
    summary: 'Get all feature flags',
    description:
        'Returns every feature flag evaluated without user context, the ones that are off as false.',
    tags: ['Feature Flags'],
    responseSchema: FeatureFlagPublicResponseSchema,
    handler: async () => featureFlagService.evaluateAll({ context: {} }),
    options: {}
});
