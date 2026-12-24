/**
 * Protected patch event organizer endpoint
 * Requires authentication and ownership
 */
import {
    EventOrganizerIdSchema,
    EventOrganizerProtectedSchema,
    type EventOrganizerUpdateHttp,
    EventOrganizerUpdateHttpSchema,
    type EventOrganizerUpdateInput,
    httpToDomainEventOrganizerUpdate,
    PermissionEnum
} from '@repo/schemas';
import { EventOrganizerService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const eventOrganizerService = new EventOrganizerService({ logger: apiLogger });

/**
 * PATCH /api/v1/protected/event-organizers/:id
 * Patch event organizer - Protected endpoint with ownership check
 */
export const protectedPatchEventOrganizerRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}',
    summary: 'Patch event organizer',
    description:
        'Partially updates an event organizer. Requires ownership or EVENT_ORGANIZER_UPDATE permission.',
    tags: ['Event Organizers'],
    requestParams: {
        id: EventOrganizerIdSchema
    },
    requestBody: EventOrganizerUpdateHttpSchema,
    responseSchema: EventOrganizerProtectedSchema,
    ownership: {
        entityType: 'eventOrganizer',
        ownershipFields: ['createdById'],
        bypassPermission: PermissionEnum.EVENT_ORGANIZER_UPDATE
    },
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        // `httpToDomainEventOrganizerUpdate` folds `email`/`phone`/`website` into
        // `contactInfo` and the socials into `socialNetworks` (renaming `linkedin`
        // to `linkedIn`). This route used to forward the raw body, and
        // `EventOrganizerUpdateInputSchema` is `.strict()`, so those flat keys
        // arrived unrecognized and the request 400'd (HOS-573).
        const domainInput: EventOrganizerUpdateInput = httpToDomainEventOrganizerUpdate(
            body as EventOrganizerUpdateHttp
        );
        const result = await eventOrganizerService.update(actor, params.id as string, domainInput);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
