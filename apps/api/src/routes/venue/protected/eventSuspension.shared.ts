/**
 * What the suspend and resume routes share: the response shape and the mapping
 * of a service result to it (HOS-2269).
 *
 * @module routes/venue/protected/eventSuspension.shared
 */
import { VenueEventOwnerSchema, withVenueEventPastFlag } from '@repo/schemas';
import type { VenueEventSuspensionOutput } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapVenueNotificationResult } from '../../../utils/venue-notifications/notification-service';

/** The event as the owner reads it after the change. */
export const VenueEventSuspensionResponseSchema = z.object({
    event: VenueEventOwnerSchema
});

/**
 * Turns a service result into the response body.
 *
 * A `VALIDATION_ERROR` (a one-off event with no upcoming date) is a well-formed
 * request that cannot be processed and answers **422** with its machine reason;
 * `NOT_FOUND` and `ALREADY_EXISTS` are thrown for the error handler (404, 409).
 *
 * @param input.result - Output of `suspendVenueEvent` / `resumeVenueEvent`.
 * @param input.ctx - The request context, used to build the 422 response.
 * @returns The response body, or the 422 response.
 * @throws {ServiceError} For every other error.
 */
export function toVenueEventSuspensionResponse(input: {
    readonly result: Parameters<
        typeof unwrapVenueNotificationResult<VenueEventSuspensionOutput>
    >[0];
    readonly ctx: Context;
}): z.infer<typeof VenueEventSuspensionResponseSchema> | Response {
    const unwrapped = unwrapVenueNotificationResult(input.result, input.ctx);
    if (unwrapped instanceof Response) return unwrapped;
    const [event] = withVenueEventPastFlag({ events: [unwrapped.event], now: new Date() });
    return { event: event as z.infer<typeof VenueEventOwnerSchema> };
}
