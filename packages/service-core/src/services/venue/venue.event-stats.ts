/**
 * venue.event-stats.ts — per-event statistics of a venue agenda (HOS-2265).
 *
 * The premium panel that lets an owner compare how each event of their agenda
 * performed over a rolling window. It reads the venue's own events (in agenda
 * order, `isPast` computed in the venue zone, the same way `getEvents.ts` does)
 * and the per-event `entity_interactions` aggregates, and returns the wire shape
 * of {@link VenueEventStatsOutputSchema}.
 *
 * ## Metric providers
 *
 * The two future metrics («Avisame» HOS-2266, guest list HOS-2274) are not
 * implemented. They are resolved through a small {@link EventMetricProvider}
 * registry so the future features plug in without touching this service; today
 * the default providers answer `null` ("not measured"), never `0`.
 *
 * @module services/venue/venue.event-stats
 */
import { EntityInteractionModel, VenueEventModel, type VenueModel } from '@repo/db';
import {
    EntityInteractionKindEnum,
    EntityTypeEnum,
    isVenueEventPast,
    ServiceErrorCode,
    type VenueEvent,
    type VenueEventStatsOutput,
    type VenueEventStatsWindow,
    VenueEventStatsWindowSchema
} from '@repo/schemas';
import { z } from 'zod';
import type { ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { liveParentOrNull } from '../../utils/live-parent';

/** Upper bound on the agenda rows one read pulls back (above `VENUE_EVENTS_MAX_TOTAL_ENTRIES`). */
const EVENTS_READ_PAGE_SIZE = 200;

/** Rolling window label to its width in days. */
const WINDOW_DAYS: Readonly<Record<VenueEventStatsWindow, number>> = {
    '7d': 7,
    '30d': 30,
    '90d': 90
};

/** Input to {@link getVenueEventStats}. */
export const GetVenueEventStatsInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    window: VenueEventStatsWindowSchema
});
export type GetVenueEventStatsInput = z.infer<typeof GetVenueEventStatsInputSchema>;

/** A future metric a provider resolves per event; `null` means "not measured". */
export interface EventMetricProvider {
    /** Stable key; matches the output schema's `metrics` field name. */
    readonly key: 'notifyMe' | 'guestList';
    /**
     * Resolves the metric for each event id. The default providers answer `null`
     * for every event because the features do not exist yet.
     */
    resolve(input: {
        readonly venueId: string;
        readonly eventIds: readonly string[];
    }): Promise<Readonly<Record<string, number | null>>>;
}

/** A provider that answers "not measured" (`null`) for every event. */
const nullProvider = (key: 'notifyMe' | 'guestList'): EventMetricProvider => ({
    key,
    resolve: async ({ eventIds }) => Object.fromEntries(eventIds.map((id) => [id, null]))
});

/** The metrics that are not implemented yet (HOS-2266, HOS-2274). */
export const DEFAULT_EVENT_METRIC_PROVIDERS: readonly EventMetricProvider[] = [
    nullProvider('notifyMe'),
    nullProvider('guestList')
];

/** Ascending by `displayOrder`, ties broken by title so the order is total. */
const byDisplayOrder = (
    a: Pick<VenueEvent, 'displayOrder' | 'title'>,
    b: Pick<VenueEvent, 'displayOrder' | 'title'>
): number =>
    a.displayOrder === b.displayOrder
        ? a.title.localeCompare(b.title)
        : a.displayOrder - b.displayOrder;

/** A per-event, per-kind `total`/`unique` pair, absent when the event had no rows. */
interface KindCount {
    readonly total: number;
    readonly unique: number;
}

/**
 * Reads per-event statistics for a venue's agenda.
 *
 * Aggregates come from {@link EntityInteractionModel.getEventStatsForVenue},
 * which already scopes to the venue's own event ids; the service never trusts
 * an id that is not one of the venue's stored events. Events are returned in
 * agenda order and every entry is included, `isActive: false` and past ones too
 * (the panel compares everything the owner still has, HOS-2254 keeps past
 * one-off entries for 60 days).
 *
 * @param model - The venue model (read through the route's listing access).
 * @param data - `{ venueId, window }`.
 * @param ctx - Optional service context for transaction propagation.
 * @param providers - Metric providers; defaults to the null ones.
 * @returns `ServiceOutput<VenueEventStatsOutput>`.
 */
export async function getVenueEventStats(
    model: VenueModel,
    data: GetVenueEventStatsInput,
    ctx?: ServiceContext,
    providers: readonly EventMetricProvider[] = DEFAULT_EVENT_METRIC_PROVIDERS
): Promise<ServiceOutput<VenueEventStatsOutput>> {
    try {
        const parsed = GetVenueEventStatsInputSchema.safeParse(data);
        if (!parsed.success) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'zodError.venue.eventStats.window.invalid'
                }
            };
        }
        const { venueId, window } = parsed.data;

        const venue = liveParentOrNull({ entity: await model.findById(venueId, ctx?.tx) });
        if (!venue) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'venue listing not found');
        }

        const eventModel = new VenueEventModel();
        const { items: rows } = await eventModel.findAll(
            { venueId },
            { pageSize: EVENTS_READ_PAGE_SIZE },
            undefined,
            ctx?.tx
        );
        const events = [...rows].sort(byDisplayOrder);
        const eventIds = events.map((event) => event.id);
        const now = new Date();

        const interactionModel = new EntityInteractionModel();
        const stats = await interactionModel.getEventStatsForVenue(
            {
                entityType: EntityTypeEnum.VENUE,
                entityId: venueId,
                eventIds,
                windowDays: WINDOW_DAYS[window]
            },
            ctx?.tx
        );

        const countByEventKind = new Map<string, Map<string, KindCount>>();
        for (const row of stats) {
            const byKind = countByEventKind.get(row.eventId) ?? new Map<string, KindCount>();
            byKind.set(row.kind, { total: row.total, unique: row.unique });
            countByEventKind.set(row.eventId, byKind);
        }

        const metricsByKey = new Map<string, Readonly<Record<string, number | null>>>();
        for (const provider of providers) {
            metricsByKey.set(provider.key, await provider.resolve({ venueId, eventIds }));
        }

        const items = events.map((event) => {
            const byKind = countByEventKind.get(event.id) ?? new Map<string, KindCount>();
            const views = byKind.get(EntityInteractionKindEnum.EVENT_IMPRESSION);
            const ticketClicks = byKind.get(EntityInteractionKindEnum.TICKET_CLICK);
            return {
                eventId: event.id,
                title: event.title,
                recurrence: event.recurrence,
                date: event.date,
                weekday: event.weekday,
                isActive: event.isActive,
                isPast: isVenueEventPast({ event, now }),
                metrics: {
                    views: { total: views?.total ?? 0, unique: views?.unique ?? 0 },
                    ticketClicks: {
                        total: ticketClicks?.total ?? 0,
                        unique: ticketClicks?.unique ?? 0
                    },
                    notifyMe: metricsByKey.get('notifyMe')?.[event.id] ?? null,
                    guestList: metricsByKey.get('guestList')?.[event.id] ?? null
                }
            };
        });

        return { data: { window, items } };
    } catch (err) {
        if (err instanceof ServiceError) {
            return { error: { code: err.code, message: err.message } };
        }
        return {
            error: {
                code: ServiceErrorCode.INTERNAL_ERROR,
                message: err instanceof Error ? err.message : 'Failed to read venue event stats'
            }
        };
    }
}
