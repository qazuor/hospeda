import {
    countActiveVenueEvents,
    EntitlementKeyEnum,
    LimitKeyEnum,
    type VenueEventPublic,
    VenueEventsReplacePayloadSchema,
    VerticalEnum
} from '@repo/schemas';
import { getVenueEvents, VenueService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { apiLogger } from '../logger';
import { readEffectiveKeys } from './user-gate';

const venueService = new VenueService({ logger: apiLogger });

/** Load the current agenda of one venue without treating a read failure as an empty agenda. */
export async function readStoredVenueEvents(input: {
    readonly listingId: string;
}): Promise<readonly VenueEventPublic[]> {
    // TYPE-WORKAROUND: the route helpers expose the same protected model through
    // the established typed accessor instead of widening VenueService's API.
    const model = (venueService as unknown as { model: Parameters<typeof getVenueEvents>[0] })
        .model;
    const result = await getVenueEvents(model, { venueId: input.listingId });
    if (result.error) throw new ServiceError(result.error.code, result.error.message);
    return result.data.events;
}

/**
 * Resolve the active-event limit request for a whole-agenda replacement.
 *
 * The no-net-increase rule lets an owner already above the cap after a downgrade
 * keep editing or reducing the agenda. Both counts use the same clock and the
 * subject resolved by listing access, so staff actions are judged by the owner's plan.
 *
 * @param input.ctx - Request context supplied by the listing-access middleware.
 * @param input.listingId - Venue whose stored and resulting agendas are counted.
 * @param input.subjectId - Effective owner whose recurrence entitlement is read.
 * @param input.body - Validated replacement payload.
 * @returns The catalog limit key and the count step 7 must allow.
 */
export async function venueActiveEventsLimit(input: {
    readonly ctx: Context;
    readonly listingId: string;
    readonly subjectId: string;
    readonly body?: Record<string, unknown>;
}): Promise<{ readonly key: LimitKeyEnum; readonly requested: number }> {
    const [storedEvents, recurrenceKeys] = await Promise.all([
        readStoredVenueEvents({ listingId: input.listingId }),
        readEffectiveKeys({
            userId: input.subjectId,
            vertical: VerticalEnum.VENUE,
            keys: [EntitlementKeyEnum.VENUE_EVENT_RECURRENCE]
        })
    ]);
    const recurrenceAllowed = recurrenceKeys[EntitlementKeyEnum.VENUE_EVENT_RECURRENCE] ?? false;
    const now = new Date();
    const previous = countActiveVenueEvents({
        events: storedEvents,
        now,
        recurrenceAllowed
    });
    const agenda = VenueEventsReplacePayloadSchema.parse(input.body ?? {});
    const resulting = countActiveVenueEvents({
        events: agenda.events,
        now,
        recurrenceAllowed
    });
    return {
        key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS,
        requested: resulting <= previous ? 0 : resulting
    };
}
