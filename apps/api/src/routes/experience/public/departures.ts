import { ExperienceDepartureParentSchema, PublicExperienceDeparturesSchema } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createPublicRoute } from '../../../utils/route-factory';
import { departureResult, departureService } from '../departure-service';

/** Lists future scheduled and full outings of a published experience. */
export const publicListDeparturesRoute = createPublicRoute({
    method: 'get',
    path: '/{experienceId}/departures',
    summary: 'List upcoming experience departures',
    description:
        'Includes full departures. Excludes cancelled, deleted and past departures and private notes.',
    tags: ['Experience'],
    requestParams: ExperienceDepartureParentSchema.shape,
    responseSchema: PublicExperienceDeparturesSchema,
    handler: async (ctx, params) =>
        departureResult(
            await departureService.listUpcoming({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string
            })
        )
});
