/**
 * venue.event-stats.schema.ts — per-event statistics of a venue agenda (HOS-2265).
 *
 * The premium panel that lets an owner compare how each event of their agenda
 * performed. It reads `entity_interactions` (HOS-2256) and its own windows; the
 * metrics of features that do not exist yet («Avisame» HOS-2266, guest list
 * HOS-2274) travel as `null` ("not measured"), never `0`.
 *
 * ## Why a window schema of its own
 *
 * `VenueStatsWindowSchema` (the listing-ficha stats of HOS-2261) already accepts
 * `7d | 30d | 90d`, but this route must not be coupled to it: the two panels
 * are different products with different gates, and sharing one enum would make
 * widening one silently widen the other. `EntityViewWindowSchema` (the basic
 * views route) stays `7d | 30d` and keeps rejecting `90d`.
 *
 * @module entities/venue/subtypes/venue.event-stats.schema
 */
import { z } from 'zod';
import {
    VenueEventDateSchema,
    VenueEventRecurrenceSchema,
    VenueEventWeekdaySchema
} from './venue.event.schema.js';

/** Rolling windows of the per-event statistics panel. */
export const VenueEventStatsWindowSchema = z.enum(['7d', '30d', '90d'], {
    message: 'zodError.venue.eventStats.window.invalid'
});
export type VenueEventStatsWindow = z.infer<typeof VenueEventStatsWindowSchema>;

/** A `total`/`unique` pair of one metric of one event. */
const VenueEventStatsCountSchema = z.object({
    total: z.number().int().nonnegative(),
    unique: z.number().int().nonnegative()
});

/** The metrics of one event. Future metrics are `null` until their feature ships. */
const VenueEventStatsMetricsSchema = z.object({
    /** Impressions of the event on the venue page (`EVENT_IMPRESSION`). */
    views: VenueEventStatsCountSchema,
    /** «Comprar entrada» taps (`TICKET_CLICK`). */
    ticketClicks: VenueEventStatsCountSchema,
    /** HOS-2266 «Avisame»: not measured yet, always `null`. */
    notifyMe: z.number().int().nonnegative().nullable(),
    /** HOS-2274 guest list: not measured yet, always `null`. */
    guestList: z.number().int().nonnegative().nullable()
});

/** One event of the agenda with its window metrics. */
const VenueEventStatsItemSchema = z.object({
    eventId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    title: z.string(),
    recurrence: VenueEventRecurrenceSchema,
    /** The calendar day of a `once` event; `null` for a `weekly` one. */
    date: VenueEventDateSchema.nullable(),
    /** The weekday of a `weekly` event; `null` for a `once` one. */
    weekday: VenueEventWeekdaySchema.nullable(),
    isActive: z.boolean(),
    /** Computed in the venue zone, never persisted (HOS-2254). */
    isPast: z.boolean(),
    metrics: VenueEventStatsMetricsSchema
});

/**
 * What `GET /api/v1/protected/venues/{id}/events/stats` answers with.
 *
 * `items` is in agenda order (the endpoint does not sort; the client sorts for
 * comparison). The QR-scans column of the spec is deliberately out of v1
 * (HOS-2276), so it is not present rather than `null`.
 */
export const VenueEventStatsOutputSchema = z.object({
    window: VenueEventStatsWindowSchema,
    items: z.array(VenueEventStatsItemSchema)
});
export type VenueEventStatsOutput = z.infer<typeof VenueEventStatsOutputSchema>;
