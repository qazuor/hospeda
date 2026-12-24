/**
 * PUT /api/v1/protected/venues/:id/daily-specials
 *
 * Replaces the venue's menú del día with the submitted document (HOS-1041).
 *
 * ## What it answers, and in what order
 *
 * 1. **Authentication** — `createCRUDRoute` over the protected router.
 * 2. **Listing access** — the write requires manage_venue_daily_special
 *    for the listing owner.
 * 3. **Ownership** — inside `replaceVenueDailySpecials`, via the same
 *    `VENUE_EDIT_OWN` / `VENUE_EDIT_ALL` gate the sibling writes use.
 *
 *
 * ## Whole document, one transaction
 *
 * The body is the ENTIRE menú del día, and an empty `specials` array is a
 * legitimate submission meaning "take it down" — the manual escape hatch beside
 * the automatic expiry, for the venue that sold out at 13:00. See
 * `packages/service-core/src/services/venue/venue.daily-specials.ts`.
 *
 * @module routes/venue/protected/putDailySpecials
 */

import {
    VenueDailySpecialsOutputSchema,
    type VenueDailySpecialsReplacePayload,
    VenueDailySpecialsReplacePayloadSchema,
    VerticalEnum
} from '@repo/schemas';
import { replaceVenueDailySpecials, VenueService } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against — see
// `brochure.ts` for why the root import breaks `instanceof`.
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const venueService = new VenueService({ logger: apiLogger });

/** Writes the specials. Exported standalone so the route test can call it directly. */
export async function handlePutVenueDailySpecials(
    ctx: Context,
    params: Record<string, unknown>,
    body: Record<string, unknown>
) {
    const actor = getActorFromContext(ctx);

    // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`, the
    // same accessor the menu, FAQ and media routes use.
    const model = (
        venueService as unknown as {
            model: Parameters<typeof replaceVenueDailySpecials>[0];
        }
    ).model;

    const result = await replaceVenueDailySpecials(model, actor, {
        venueId: params.id as string,
        // TYPE-WORKAROUND: the factory hands the handler a
        // `Record<string, unknown>`, but the body has already been validated
        // against `VenueDailySpecialsReplacePayloadSchema` by the route;
        // the service re-parses it anyway, so the cast asserts nothing the next
        // line does not verify.
        specials: body as unknown as VenueDailySpecialsReplacePayload
    });

    if (result.error) {
        throw new ServiceError(result.error.code, result.error.message);
    }

    return result.data;
}

export const protectedPutVenueDailySpecialsRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/daily-specials',
    summary: 'Replace the menú del día of a venue listing',
    description:
        'Replaces the listing’s daily specials with the submitted document. Each special carries its own inclusive validity window and stops being shown publicly once it passes — no job runs and nothing has to be taken down by hand. An empty specials array removes them immediately. Owner-only, and requires the manage_venue_daily_special entitlement granted by the professional venue plan and above.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: ({ body }) => [
            {
                id: 'dailySpecials',
                intent:
                    Array.isArray(body?.specials) && body.specials.length === 0 ? 'delete' : 'write'
            }
        ]
    },
    tags: ['Venue', 'Venue Daily Specials'],
    protectedTag: false,
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: VenueDailySpecialsReplacePayloadSchema,
    responseSchema: VenueDailySpecialsOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handlePutVenueDailySpecials(ctx, params, body)
});
