/**
 * PUT /api/v1/protected/venues/:id/events
 *
 * Replaces the venue's own agenda with the submitted document (HOS-1042).
 *
 * ## What it answers, and in what order
 *
 * 1. **Authentication** — `createCRUDRoute` over the protected router.
 * 2. **Listing access** — the write requires manage_venue_events
 *    for the listing owner.
 * 3. **Ownership** — inside `replaceVenueEvents`, via the same
 *    `VENUE_EDIT_OWN` / `VENUE_EDIT_ALL` gate the sibling writes use.
 *
 *
 * ## Whole document, one transaction
 *
 * The body is the ENTIRE agenda, and an empty `events` array is a legitimate
 * submission meaning "take it down" — a venue that stopped doing live music
 * needs a way to say so. See
 * `packages/service-core/src/services/venue/venue.events.ts` for why
 * the agenda is written whole where `venue_media` is written per row.
 *
 * @module routes/venue/protected/putEvents
 */

import {
    ServiceErrorCode,
    VENUE_EVENTS_MAX_ENTRIES,
    VenueEventsOwnerOutputSchema,
    type VenueEventsReplacePayload,
    VenueEventsReplacePayloadSchema,
    VerticalEnum,
    withVenueEventPastFlag
} from '@repo/schemas';
import { replaceVenueEvents, VenueService } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against — see
// `brochure.ts` for why the root import breaks `instanceof`.
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { ZodError, z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import {
    readStoredVenueEvents,
    venueActiveEventsLimit
} from '../../../utils/listing-access/venue-events-limit';
import { apiLogger } from '../../../utils/logger';
import { RefinedBodyValidationError } from '../../../utils/refined-body';
import { createProtectedRoute } from '../../../utils/route-factory';
import { transformZodError } from '../../../utils/zod-error-transformer';
import { venueEventsPayloadCarriesNewWeekly } from './putEvents.helpers';

const venueService = new VenueService({ logger: apiLogger });

/** Writes the agenda. Exported standalone so the route test can call it directly. */
export async function handlePutVenueEvents(
    ctx: Context,
    params: Record<string, unknown>,
    body: Record<string, unknown>
) {
    const actor = getActorFromContext(ctx);

    // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`, the
    // same accessor the FAQ, media and menu routes use.
    const model = (venueService as unknown as { model: Parameters<typeof replaceVenueEvents>[0] })
        .model;

    const result = await replaceVenueEvents(model, actor, {
        venueId: params.id as string,
        // TYPE-WORKAROUND: the factory hands the handler a
        // `Record<string, unknown>`, but the body has already been validated
        // against `VenueEventsReplacePayloadSchema` by the route; the
        // service re-parses it anyway, so the cast asserts nothing the next line
        // does not verify.
        agenda: body as unknown as VenueEventsReplacePayload
    });

    if (result.error) {
        // HOS-3195: a service refusal carrying a `zodError.*` key (the 30-entry
        // ceiling, a new past entry) answers in the same rich shape an ordinary
        // field rule does: `details[].messageKey` + `params`, which the clients
        // translate. A flat `{ message: 'zodError.venue.events.max' }` reached
        // the screen as a bare key with no `{{max}}` to fill.
        if (
            result.error.code === ServiceErrorCode.VALIDATION_ERROR &&
            result.error.message.startsWith('zodError.')
        ) {
            const ceiling = result.error.message === 'zodError.venue.events.max';
            throw new RefinedBodyValidationError(
                transformZodError(
                    new ZodError([
                        ceiling
                            ? {
                                  code: 'too_big',
                                  origin: 'array',
                                  maximum: VENUE_EVENTS_MAX_ENTRIES,
                                  inclusive: true,
                                  path: ['events'],
                                  message: result.error.message,
                                  input: undefined
                              }
                            : {
                                  code: 'custom',
                                  path: ['events'],
                                  message: result.error.message,
                                  input: undefined
                              }
                    ])
                )
            );
        }
        throw new ServiceError(
            result.error.code,
            result.error.message,
            result.error.details,
            result.error.reason
        );
    }

    return { events: withVenueEventPastFlag({ events: result.data.events, now: new Date() }) };
}

export const protectedPutVenueEventsRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/events',
    summary: 'Replace the venue events agenda of a venue listing',
    description:
        'Replaces the listing’s own events with the submitted document. Each entry is either dated (recurrence "once" with a date) or weekly (recurrence "weekly" with a weekday 0-6, Sunday-based); the two are mutually exclusive and the payload is rejected if an entry declares neither or both. An empty events array takes the agenda down. Owner-only, and requires the manage_venue_events entitlement granted by the professional venue plan and above.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: ({ body }) => [
            {
                id: 'venueEvents',
                intent: Array.isArray(body?.events) && body.events.length === 0 ? 'delete' : 'write'
            }
        ],
        sectionTraits: ({ body, listingId }) => {
            if (body === undefined) return [];
            return (async () => {
                const storedEvents = await readStoredVenueEvents({ listingId });
                return venueEventsPayloadCarriesNewWeekly({
                    body: body as VenueEventsReplacePayload,
                    storedEvents
                })
                    ? ['recurrence']
                    : [];
            })();
        },
        limit: venueActiveEventsLimit
    },
    tags: ['Venue', 'Venue Events'],
    protectedTag: false,
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: VenueEventsReplacePayloadSchema,
    responseSchema: VenueEventsOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handlePutVenueEvents(ctx, params, body)
});
