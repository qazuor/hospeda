import {
    PermissionEnum,
    type VenueMenuTranslationRequest,
    VenueMenuTranslationRequestSchema,
    VenueMenuTranslationResponseSchema,
    VerticalEnum
} from '@repo/schemas';
import { z } from 'zod';
import { proposeMenuTranslation } from '../../../services/translation/menu-translation';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Propose EN/PT menu translations for the owner to review before saving. */
export const protectedProposeVenueMenuTranslationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/menu/translations/ai',
    summary: 'Propose translations for a batch of menu draft rows',
    description:
        'Returns suggestions only. Share operationId across batches of a click. Saving approved translations uses the existing menu PUT.',
    tags: ['Venue', 'Venue Menu'],
    requiredPermissions: [PermissionEnum.VENUE_EDIT_OWN],
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    requestBody: VenueMenuTranslationRequestSchema,
    responseSchema: VenueMenuTranslationResponseSchema,
    successStatusCode: 200,
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        ownerOnly: true,
        idParam: 'id',
        listingSection: { id: 'menu', intent: 'write' },
        sectionTraits: ['translations']
    },
    handler: async (ctx, params, body) =>
        proposeMenuTranslation({
            venueId: String(params.id),
            ownerId: getActorFromContext(ctx).id,
            ...(body as VenueMenuTranslationRequest)
        })
});
