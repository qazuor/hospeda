/**
 * Protected create accommodation DRAFT endpoint.
 *
 * Receives the minimum payload needed to spin up a placeholder accommodation
 * (name, summary, type, destinationId, optional description) and persists it
 * with `lifecycleState: DRAFT` and the authenticated user as owner.
 *
 * Used by the public web "publicar" entry point. After the POST succeeds the
 * web app redirects the host to the admin panel edit page so they can fill
 * in the rest of the listing (location, price, photos, amenities, etc.).
 */

import {
    type AccommodationCreateDraftHttp,
    AccommodationCreateDraftHttpSchema,
    AccommodationProtectedSchema,
    httpToDomainAccommodationCreateDraft,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { getActorFromContext } from '../../../utils/actor';
import { stripRichDescriptionFields } from '../../../utils/entitlement-filter';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * POST /api/v1/protected/accommodations/draft
 * Create accommodation in DRAFT state with the minimum required fields.
 */
export const protectedCreateAccommodationDraftRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/draft',
    summary: 'Create accommodation draft',
    description:
        'Creates a new accommodation with publicationStatus=DRAFT and the minimum required fields. Requires ACCOMMODATION_CREATE permission.',
    tags: ['Accommodations'],
    requiredPermissions: [PermissionEnum.ACCOMMODATION_CREATE],
    requestBody: AccommodationCreateDraftHttpSchema,
    responseSchema: AccommodationProtectedSchema,
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'CREATE' },
    // CREATE keeps drafts unlimited; PB1 counts published listings at publication (V6.1; V2.md:434-438).
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const domainInput = httpToDomainAccommodationCreateDraft(
            body as AccommodationCreateDraftHttp,
            actor.id
        );
        const result = await accommodationService.create(actor, domainInput);

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        // BETA-199: `AccommodationProtectedSchema` declares the premium
        // rich-description pair so the owner's editor GET can show translation
        // status for it. That GET gates the pair on the owner's plan; EVERY other
        // route on this schema — including this one — drops it unconditionally.
        // This response echoes a mutated entity and has no use for rich text, so
        // an unconditional drop keeps the payload identical to what it was before
        // the pair was declared, with no entitlement lookup and no gate to
        // get wrong. See the schema comment for the full contract.
        return stripRichDescriptionFields(result.data);
    },
    options: {
        // CREATE keeps drafts unlimited; PB1 counts published listings at publication (V6.1; V2.md:434-438).
    }
});
