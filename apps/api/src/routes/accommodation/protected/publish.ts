/**
 * Protected publish accommodation endpoint
 * Requires authentication and ownership
 */
import {
    AccommodationIdSchema,
    AccommodationProtectedSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { captureAccommodationPublished } from '../../../services/listing-publication/accommodation-published-analytics';
import {
    markAlreadyPublished,
    wasAlreadyPublished
} from '../../../services/listing-publication/already-published';
import { ListingPublicationService } from '../../../services/listing-publication/listing-publication.service';
import { getActorFromContext } from '../../../utils/actor';
import { stripRichDescriptionFields } from '../../../utils/entitlement-filter';
import { createProtectedRoute } from '../../../utils/route-factory';
import { getVisitorContext } from '../../../utils/visitor-context';

const listingPublicationService = new ListingPublicationService();

/**
 * POST /api/v1/protected/accommodations/:id/publish
 * Publishes a DRAFT or billing-unpublished accommodation immediately through PB1.
 *
 * Protected endpoint with ownership check. No entitlement gate at the route
 * level — PB1 checks coverage and starts T1 in the locked transaction when eligible.
 */
export const protectedPublishAccommodationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    path: '/{id}/publish',
    summary: 'Publish accommodation',
    description:
        'Transitions an accommodation from DRAFT (or INACTIVE) to ACTIVE. Requires either an active owner subscription or an unused free trial for this vertical (which this endpoint starts), plus ownership or ACCOMMODATION_UPDATE_ANY permission.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    responseSchema: AccommodationProtectedSchema,
    successStatusCode: (result) => (wasAlreadyPublished({ result }) ? 200 : 201),
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'PUBLISH', idParam: 'id' },
    ownership: {
        entityType: 'accommodation',
        ownershipFields: ['ownerId', 'createdById'],
        bypassPermission: PermissionEnum.ACCOMMODATION_UPDATE_ANY
    },
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const visitor = getVisitorContext(ctx);
        const data = await listingPublicationService.publish({ actor, id: params.id as string });

        const noop = wasAlreadyPublished({ result: data });
        if (!noop)
            captureAccommodationPublished({
                actorId: actor.id,
                accommodation: data,
                ...(visitor ? { visitor } : {})
            });

        // BETA-199: `AccommodationProtectedSchema` declares the premium
        // rich-description pair so the owner's editor GET can show translation
        // status for it. That GET gates the pair on the owner's plan; EVERY other
        // route on this schema — including this one — drops it unconditionally.
        // This response echoes a mutated entity and has no use for rich text, so
        // an unconditional drop keeps the payload identical to what it was before
        // the pair was declared, with no entitlement lookup and no gate to
        // get wrong. See the schema comment for the full contract.
        // The marker has to sit on the object the factory receives, and stripping copies.
        if (noop) return markAlreadyPublished({ result: stripRichDescriptionFields(data) });
        return stripRichDescriptionFields(data);
    }
});
