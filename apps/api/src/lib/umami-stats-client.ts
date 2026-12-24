/**
 * @file umami-stats-client.ts
 * @description Read-only Umami adapter for the owner traffic stats (HOS-2119, T-046).
 *
 * Implements `TrafficStatsClientPort`. Every request carries the entity filter
 * (`tag=<entityId>` for pageview-based reads, `pf_entity_id=eq.<entityId>` for
 * event-data reads): an Umami query without its filter answers the SITE total,
 * which would leak other owners' numbers. Shapes verified against Umami 3.5.0
 * (see `.specs/HOS-2119-posthog-to-umami/docs/umami-spike-findings.md`).
 */

import { AnalyticsEvents } from '@repo/analytics';
import type { ListingTrafficBreakdownItem } from '@repo/schemas';
import type {
    FunnelCounts,
    GetBreakdownInput,
    TrafficStatsClientPort,
    TrafficStatsScope
} from '@repo/service-core';
import { z } from 'zod';
import { apiLogger } from '../utils/logger';
import { createUmamiRequester, UMAMI_STATS_TIMEOUT_MS, UmamiStatsError } from './umami-http';

export type { UmamiStatsErrorKind } from './umami-http';
export { UMAMI_STATS_TIMEOUT_MS, UmamiStatsError };

/** Event names read for the contact funnel. */
const CONTACT_STARTED_EVENT = 'contact_owner_started';
const CONTACT_COMPLETED_EVENT = 'contact_owner_completed';

/** Event sent by listing pages entered from a same-site page (T-075). */
const INTERNAL_ENTRY_EVENT = AnalyticsEvents.listingInternalEntry;

/** Options of {@link createUmamiStatsClient}. */
export interface CreateUmamiStatsClientInput {
    /** Base URL of the Umami instance (`HOSPEDA_UMAMI_URL`). */
    readonly baseUrl: string;
    /** Website id of the web surface (`HOSPEDA_UMAMI_WEBSITE_ID_WEB`). */
    readonly websiteId: string;
    /** View-only API key (`HOSPEDA_UMAMI_API_KEY`). Never logged. */
    readonly apiKey: string;
    /** Fetch implementation; defaults to the global `fetch`. */
    readonly fetchImpl?: typeof fetch;
}

const MetricsSchema = z.array(z.object({ x: z.string().nullable(), y: z.number() }));
const StatsSchema = z.object({ pageviews: z.number(), visitors: z.number() });
/** `count` is the EVENT count (measured on Umami 3.5.0); `isCapped` flags a truncated count. */
const PivotSchema = z.object({ count: z.number(), isCapped: z.boolean().optional() });
/**
 * `metrics/expanded?type=event` rows. `visitors` is DISTINCT visitors per event name
 * (measured on Umami 3.5.0); `pageviews` (the event count, a string) is ignored.
 */
const ExpandedEventMetricsSchema = z.array(
    z.object({ name: z.string(), visitors: z.coerce.number().int().nonnegative() })
);
const EntityIdSchema = z.string().uuid();

/**
 * Last-line guard: an empty/invalid filter value makes Umami answer the SITE total,
 * which would leak other owners' numbers, so reject before any request is built.
 */
function assertEntityId(entityId: string): void {
    if (!EntityIdSchema.safeParse(entityId).success) {
        throw new UmamiStatsError({ kind: 'schema', message: 'Invalid entity id for Umami read' });
    }
}

/**
 * Creates the Umami-backed stats client.
 *
 * @param input - Connection settings
 * @returns A `TrafficStatsClientPort` implementation
 * @example
 * ```ts
 * const client = createUmamiStatsClient({ baseUrl, websiteId, apiKey });
 * const rows = await client.getBreakdown({ ...scope, dimension: 'referrer' });
 * ```
 */
export function createUmamiStatsClient(input: CreateUmamiStatsClientInput): TrafficStatsClientPort {
    const { websiteId, apiKey, fetchImpl = fetch } = input;
    const base = input.baseUrl.replace(/\/+$/, '');

    const request = createUmamiRequester({ baseUrl: base, websiteId, apiKey, fetchImpl });

    function range(scope: TrafficStatsScope): Record<string, string | number> {
        return { startAt: scope.startAt, endAt: scope.endAt, timezone: scope.timeZone };
    }

    function readStats(scope: TrafficStatsScope) {
        return request({
            path: 'stats',
            params: { ...range(scope), tag: scope.entityId },
            schema: StatsSchema
        });
    }

    async function countEvent(scope: TrafficStatsScope, eventName: string): Promise<number> {
        const result = await request({
            path: 'event-data-pivot',
            params: {
                ...range(scope),
                eventName,
                pf_entity_id: `eq.${scope.entityId}`,
                pageSize: 1
            },
            schema: PivotSchema
        });
        if (result.isCapped === true) {
            apiLogger.warn({
                message: 'Umami event count is capped; contact figure is a lower bound',
                eventName,
                entityId: scope.entityId
            });
        }
        return result.count;
    }

    return {
        async getBreakdown(
            args: GetBreakdownInput
        ): Promise<readonly ListingTrafficBreakdownItem[]> {
            assertEntityId(args.entityId);
            const rows = await request({
                path: 'metrics',
                params: { ...range(args), type: args.dimension, tag: args.entityId },
                schema: MetricsSchema
            });
            // Defensive: drop a null/empty `x` (a row always needs a label). Umami itself omits
            // direct traffic from `metrics` (measured on 3.5.0), the service derives it.
            return rows.flatMap((row) =>
                row.x !== null && row.x.trim() !== '' ? [{ value: row.x, count: row.y }] : []
            );
        },

        async getFunnelCounts(scope: TrafficStatsScope): Promise<FunnelCounts> {
            assertEntityId(scope.entityId);
            const [stats, contactStarted, contactCompleted] = await Promise.all([
                readStats(scope),
                countEvent(scope, CONTACT_STARTED_EVENT),
                countEvent(scope, CONTACT_COMPLETED_EVENT)
            ]);
            return {
                views: stats.pageviews,
                visitors: stats.visitors,
                contactStarted,
                contactCompleted
            };
        },

        async getVisitorCount(scope: TrafficStatsScope): Promise<number> {
            assertEntityId(scope.entityId);
            const stats = await readStats(scope);
            return stats.visitors;
        },

        async getInternalEntryVisitors(scope: TrafficStatsScope): Promise<number> {
            assertEntityId(scope.entityId);
            const rows = await request({
                path: 'metrics/expanded',
                params: { ...range(scope), type: 'event', tag: scope.entityId },
                schema: ExpandedEventMetricsSchema
            });
            return rows.find((row) => row.name === INTERNAL_ENTRY_EVENT)?.visitors ?? 0;
        }
    };
}
