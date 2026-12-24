/**
 * Protected experience comparison endpoint (HOS-3128)
 */
import {
    ExperienceComparisonRequestSchema,
    ExperienceComparisonResponseSchema,
    VerticalEnum
} from '@repo/schemas';
import { ExperienceService } from '@repo/service-core';
import type { Context } from 'hono';
import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { getActorFromContext } from '../../../utils/actor';
import { enforceUserGate } from '../../../utils/listing-access/user-gate';
import {
    fetchExperienceAmenities,
    fetchExperienceFeatures
} from '../../../utils/listing-catalog-relations';
import { loadComparableListings, publicCompareActor } from '../../../utils/listing-compare';
import { apiLogger } from '../../../utils/logger';
import { projectPublicListings } from '../../../utils/public-listing-projector';
import { createProtectedRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/**
 * POST /api/v1/protected/experiences/compare
 * Side-by-side comparison of experiences, the twin of the accommodation endpoint.
 *
 * Gate order: authentication and validated request shape run before the
 * tourist `can_compare_accommodations` entitlement and the `max_compare_items`
 * batch limit (the SAME catalog key and limit accommodation uses, HOS-2961);
 * the listings are read last. Each experience is read and projected exactly like the
 * public detail route, so the response never carries more than a stranger can
 * already see. Experiences the actor cannot view are silently omitted.
 *
 * Returns 200 OK (a read).
 */
export const compareExperiencesRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/compare',
    summary: 'Compare experiences side by side',
    description:
        'Returns the public comparison projection for each requested experience, ordered to match the input IDs. ' +
        'Requires the CAN_COMPARE_ACCOMMODATIONS entitlement; the batch size is capped by the plan max_compare_items limit (catalog data). ' +
        'Non-viewable experiences are silently omitted. Returns 200 OK.',
    tags: ['Experience'],
    requestBody: ExperienceComparisonRequestSchema,
    responseSchema: ExperienceComparisonResponseSchema,
    successStatusCode: 200,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const input = body as { ids: string[] };
        const publicActor = publicCompareActor();
        await enforceUserGate({
            userId: actor.id,
            vertical: VerticalEnum.TOURIST,
            keys: ['can_compare_accommodations'],
            limit: async () => ({ key: 'max_compare_items', requested: input.ids.length })
        });

        const items = await loadComparableListings({
            ids: input.ids,
            // Rows are strictly PUBLIC whoever compares (no own drafts, no `*_VIEW_ALL` staff
            // bypass): the read runs as a guest. The authenticated actor only feeds the gate.
            read: (id) => experienceService.getById(publicActor, id),
            project: async (experience) => {
                const [amenities, features] = await Promise.all([
                    fetchExperienceAmenities(experience.id),
                    fetchExperienceFeatures(experience.id)
                ]);
                const [projected] = await projectPublicListings({
                    vertical: 'experience',
                    onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store'),
                    listings: [
                        {
                            ...experience,
                            isFeatured: resolvePublicIsFeatured(experience),
                            amenities: amenities.length > 0 ? amenities : undefined,
                            features: features.length > 0 ? features : undefined
                        }
                    ]
                });
                return projected;
            }
        });

        return { items };
    }
});
