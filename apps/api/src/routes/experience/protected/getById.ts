/**
 * Protected experience get-by-ID endpoint (T-020)
 * Returns an experience listing with owner-tier projection for the authenticated
 * owner. Non-owners without the EXPERIENCE_VIEW_ALL bypass permission receive
 * NOT_FOUND so that owner-private fields (contactInfo, ownerId,
 * lifecycleState, richDescription, audit dates) are never leaked.
 */
import { ExperienceProtectedSchema, PermissionEnum } from '@repo/schemas';
import { ExperienceService, entityNotFoundError, ServiceError } from '@repo/service-core';
import { readListingAccessFacts, resolveResourceStep } from '@repo/verticals';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/**
 * GET /api/v1/protected/experiences/:id
 * Get experience listing by ID — Protected endpoint (owner view only).
 *
 * The resource step admits only the owner, or an actor
 * holding EXPERIENCE_VIEW_ALL (staff / admin) may retrieve this endpoint.
 * Non-owners receive NOT_FOUND to prevent leaking owner-private fields exposed
 * by ExperienceProtectedSchema (contactInfo, lifecycleState, audit dates).
 * The write path (updateOwn) retains its own ownership gate and is unaffected.
 */
export const protectedGetExperienceByIdRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}',
    summary: 'Get experience listing by ID (protected)',
    description:
        'Returns an experience listing with owner-tier fields. Only the owner or staff with EXPERIENCE_VIEW_ALL may access this endpoint.',
    tags: ['Experience'],
    emailUnverifiedOperation: 'READ_OWN',
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: ExperienceProtectedSchema.nullable(),
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const result = await experienceService.getById(actor, params.id as string);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const entity = result.data;

        // Ownership gate: only the owner or a staff actor with EXPERIENCE_VIEW_ALL
        // may read owner-private fields through the protected tier.
        // HOS-600: composed by the shared helper so this branch is byte-identical
        // to the missing-row 404 the service raises above. The literal it replaces
        // (`'Experience not found'`) differed from the service's
        // `'experience not found'` by one capital letter, which was enough to tell
        // a caller that the id they were holding is real.
        const hasViewAll = actor.permissions?.includes(PermissionEnum.EXPERIENCE_VIEW_ALL);
        if (!hasViewAll) {
            const access = resolveResourceStep({
                actorId: actor.id,
                facts: readListingAccessFacts({ entity }),
                operation: 'READ_OWN'
            });
            if (!access.allowed) {
                throw entityNotFoundError({ entityName: ExperienceService.ENTITY_NAME });
            }
        }

        if (!entity) {
            return null;
        }

        // Seed the owner editor's amenity/feature multi-select: the protected
        // schema carries these read-back IDs, which the entity projection does
        // not include (junction relations live in separate tables).
        // HOS-1049: the owner editor needs to know whether it may OFFER the
        // how-to-get-there field, and the stored value alone cannot say — it
        // records what was written, not whether it may still be. Resolved live
        // off the CURRENT subscription, same call the public routes make.
        //
        // The stored `meetingPointDirections` itself is NOT withheld here even
        // when this is false: a downgraded provider must still see what they
        // typed, or the form re-opens blank and the next save erases it. The
        // PUBLIC tier is where the value is withheld; this tier is the owner
        // reading their own row.
        const [{ amenityIds, featureIds, amenityAttributes }, additionalDestinations] =
            await Promise.all([
                experienceService.loadJunctionIds(entity.id),
                // HOS-2640: seeds the editor's «destinos adicionales» section.
                experienceService.loadAdditionalDestinations(entity.id)
            ]);
        // meetingPointDirectionsEnabled was a per-plan gate removed with the
        // legacy billing system (HOS-1416); always enabled now.
        return {
            ...entity,
            amenityIds,
            featureIds,
            amenityAttributes,
            additionalDestinations,
            meetingPointDirectionsEnabled: true
        };
    }
});
