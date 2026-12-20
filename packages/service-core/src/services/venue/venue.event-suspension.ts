/**
 * venue.event-suspension.ts
 *
 * Suspend and resume ONE event of a venue's agenda (HOS-2269, spec 6.2).
 *
 * "Suspend" means: this event does not happen on its NEXT date. For a `once`
 * event that is its date; for a `weekly` one, the next week it occurs. The date
 * is stored in `venue_events.suspended_for_date` and goes inert by itself once
 * it is past (compared against the market day, no job), so a weekly event comes
 * back the following week. Cutting the whole series is what parking
 * (`is_active = false`) already does.
 *
 * Two endpoints and not a field of the agenda PUT, on purpose: the PUT sends
 * the whole document, and a client that does not know the field would overwrite
 * it. `replaceVenueEvents` never writes `suspended_for_date`.
 *
 * Both writes feed the same change tracking as the agenda diff (snapshot and
 * `change_touched_at`), in the same transaction, so the notice job sees them.
 *
 * Permissions: the same gate every venue write uses (`VENUE_EDIT_OWN` /
 * `VENUE_EDIT_ALL`). The `manage_venue_events` entitlement is the route's gate.
 *
 * @module venue.event-suspension
 */
import { VenueEventModel, type VenueModel, withTransaction } from '@repo/db';
import { ServiceErrorCode, type VenueEvent, type VenueEventPublic } from '@repo/schemas';
import { computeNextOccurrence, getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import type { Actor, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { recordListingSubEntityEdit } from '../listing/listing-owner-act';
import { buildChangeTracking } from './venue.event-change-tracking';
import { projectEvent, requireVenue } from './venue.events';
import { checkVenueCanEditFaqs } from './venue.permissions';

const VenueEventSuspensionInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    eventId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
});

/** Machine reasons the routes surface on the refusals. */
export const VENUE_EVENT_SUSPENSION_REASONS = {
    /** `once` event whose date has passed: there is nothing left to suspend. */
    NO_NEXT_OCCURRENCE: 'NO_NEXT_OCCURRENCE',
    ALREADY_SUSPENDED: 'ALREADY_SUSPENDED',
    NOT_SUSPENDED: 'NOT_SUSPENDED'
} as const;

/** Input of {@link suspendVenueEvent} and {@link resumeVenueEvent}. */
export interface VenueEventSuspensionInput {
    readonly venueId: string;
    readonly eventId: string;
}

/** What suspend and resume answer with. */
export interface VenueEventSuspensionOutput {
    readonly event: VenueEventPublic;
}

type Mode = 'suspend' | 'resume';

/** A suspension that is already past is inert: it counts as "not suspended". */
function liveSuspension(row: Pick<VenueEvent, 'suspendedForDate'>, today: string): string | null {
    return row.suspendedForDate !== null && row.suspendedForDate >= today
        ? row.suspendedForDate
        : null;
}

async function applySuspension(input: {
    readonly model: VenueModel;
    readonly actor: Actor;
    readonly data: VenueEventSuspensionInput;
    readonly ctx?: ServiceContext;
    readonly mode: Mode;
}): Promise<ServiceOutput<VenueEventSuspensionOutput>> {
    const { model, actor, ctx, mode } = input;
    try {
        const parsed = VenueEventSuspensionInputSchema.safeParse(input.data);
        if (!parsed.success) {
            const messages = parsed.error.issues
                .map((i) => `${i.path.join('.')}: ${i.message}`)
                .join('; ');
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: `Validation failed: ${messages}`
                }
            };
        }
        const { venueId, eventId } = parsed.data;
        const venue = await requireVenue(model, venueId, ctx?.tx);
        checkVenueCanEditFaqs(actor, venue);

        const eventModel = new VenueEventModel();
        let result: VenueEventPublic | undefined;

        const run = async (tx: NonNullable<ServiceContext['tx']>): Promise<void> => {
            // Scoped by BOTH ids: an event of another venue is a missing resource.
            const row = await eventModel.findOne({ id: eventId, venueId }, tx);
            if (!row) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'venue event not found');
            }
            const now = new Date();
            const today = getLocalDateString({ instant: now });
            const live = liveSuspension(row, today);

            let suspendedForDate: string | null;
            if (mode === 'suspend') {
                const next = computeNextOccurrence({ ...row, from: now });
                if (!next) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'the event has no upcoming date to suspend',
                        { reason: VENUE_EVENT_SUSPENSION_REASONS.NO_NEXT_OCCURRENCE },
                        VENUE_EVENT_SUSPENSION_REASONS.NO_NEXT_OCCURRENCE
                    );
                }
                if (live === next.date) {
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'the event is already suspended for its next date',
                        { reason: VENUE_EVENT_SUSPENSION_REASONS.ALREADY_SUSPENDED },
                        VENUE_EVENT_SUSPENSION_REASONS.ALREADY_SUSPENDED
                    );
                }
                suspendedForDate = next.date;
            } else {
                if (live === null) {
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'the event is not suspended',
                        { reason: VENUE_EVENT_SUSPENSION_REASONS.NOT_SUSPENDED },
                        VENUE_EVENT_SUSPENSION_REASONS.NOT_SUSPENDED
                    );
                }
                suspendedForDate = null;
            }

            const tracking = buildChangeTracking({
                stored: row,
                next: { ...row, suspendedForDate },
                now,
                parked: row.isActive === false
            });
            const updated = await eventModel.update(
                { id: eventId, venueId },
                { suspendedForDate, ...tracking, updatedAt: now, updatedById: actor.id },
                tx
            );
            result = projectEvent(updated ?? { ...row, suspendedForDate });
            // AC:V9a:7 — the owner act commits with the write.
            await recordListingSubEntityEdit({
                entityType: 'venue',
                listing: venue,
                actor,
                field: 'events',
                ctx: { ...ctx, tx }
            });
        };

        if (ctx?.tx) {
            await run(ctx.tx);
        } else {
            await withTransaction(async (tx) => {
                await run(tx);
            });
        }
        if (!result) {
            throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'suspension produced no event');
        }
        return { data: { event: result } };
    } catch (err) {
        if (err instanceof ServiceError) {
            return {
                error: {
                    code: err.code,
                    message: err.message,
                    ...(err.reason ? { reason: err.reason, details: err.details } : {})
                }
            };
        }
        return {
            error: {
                code: ServiceErrorCode.INTERNAL_ERROR,
                message: err instanceof Error ? err.message : `Failed to ${mode} venue event`
            }
        };
    }
}

/**
 * Suspends the next date of an event and tracks the change for the notice job.
 *
 * Errors: `NOT_FOUND` (the event is not of this venue), `ALREADY_EXISTS`
 * (reason `ALREADY_SUSPENDED`: that date is already suspended),
 * `VALIDATION_ERROR` (reason `NO_NEXT_OCCURRENCE`: a past `once` event).
 *
 * @param model - VenueModel instance.
 * @param actor - The actor performing the action.
 * @param data - `{ venueId, eventId }`.
 * @param ctx - Optional service context for transaction propagation.
 * @returns The event as stored now.
 */
export function suspendVenueEvent(
    model: VenueModel,
    actor: Actor,
    data: VenueEventSuspensionInput,
    ctx?: ServiceContext
): Promise<ServiceOutput<VenueEventSuspensionOutput>> {
    return applySuspension({ model, actor, data, ctx, mode: 'suspend' });
}

/**
 * Lifts the suspension of an event and tracks the change for the notice job.
 *
 * Errors: `NOT_FOUND`, `ALREADY_EXISTS` (reason `NOT_SUSPENDED`).
 *
 * @param model - VenueModel instance.
 * @param actor - The actor performing the action.
 * @param data - `{ venueId, eventId }`.
 * @param ctx - Optional service context for transaction propagation.
 * @returns The event as stored now.
 */
export function resumeVenueEvent(
    model: VenueModel,
    actor: Actor,
    data: VenueEventSuspensionInput,
    ctx?: ServiceContext
): Promise<ServiceOutput<VenueEventSuspensionOutput>> {
    return applySuspension({ model, actor, data, ctx, mode: 'resume' });
}
