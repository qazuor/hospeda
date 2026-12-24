/**
 * @file umami-site-stats-client.ts
 * @description Read-only Umami adapter for the PUBLIC sales stats snapshot
 * (HOS-3217 T-6). Sibling of `umami-stats-client.ts`: same plumbing
 * (`umami-http.ts`), but its reads are SITE-wide or narrowed to one vertical's
 * public pages with the `path=c.<segment>` ("contains") filter, never per entity.
 *
 * Assumptions to verify in the staging smoke (the credentials needed to measure
 * them live are not available at implementation time): Umami 3.5.0 accepts the
 * `c.` operator on `path`; `region` values look like `AR-E`; the series answer
 * carries `pageviews` and `sessions` arrays. A rejected filter answers 4xx or a
 * shape mismatch, which the caller treats as "filter unreliable".
 */

import type {
    PublicStatsSeriesUnit,
    PublicStatsUmamiPoint,
    PublicStatsUmamiPort,
    PublicStatsUmamiRow
} from '@repo/service-core';
import {
    getUtcInstantForLocalEndOfDay,
    getUtcInstantForLocalMidnight,
    MARKET_TIMEZONE
} from '@repo/utils';
import { z } from 'zod';
import { createUmamiRequester } from './umami-http';

/** Options of {@link createUmamiSiteStatsClient}. */
export interface CreateUmamiSiteStatsClientInput {
    /** Base URL of the Umami instance. */
    readonly baseUrl: string;
    /** Website id of the web surface. */
    readonly websiteId: string;
    /** View-only API key. Never logged. */
    readonly apiKey: string;
    /** Fetch implementation; defaults to the global `fetch`. */
    readonly fetchImpl?: typeof fetch;
    /** Per-request timeout in ms. */
    readonly timeoutMs?: number;
}

/** Rows kept per breakdown (the public list is capped at 10). */
const BREAKDOWN_LIMIT = 50;
/** Page size and page cap of the per-path walk. */
const PATH_PAGE_SIZE = 500;
const PATH_MAX_PAGES = 40;

const StatsSchema = z.object({
    pageviews: z.number(),
    visitors: z.number(),
    visits: z.number().optional(),
    bounces: z.number().optional()
});
const MetricsSchema = z.array(z.object({ x: z.string().nullable(), y: z.coerce.number() }));
const SeriesEntrySchema = z.array(z.object({ x: z.string(), y: z.coerce.number() }));
const SeriesSchema = z
    .object({
        pageviews: SeriesEntrySchema,
        sessions: SeriesEntrySchema.optional(),
        visitors: SeriesEntrySchema.optional()
    })
    .refine((v) => v.sessions !== undefined || v.visitors !== undefined);

const UNIT_SLICE: Readonly<Record<PublicStatsSeriesUnit, number>> = {
    hour: 13, // YYYY-MM-DDTHH
    day: 10, // YYYY-MM-DD
    month: 7 // YYYY-MM
};

/** Normalizes a bucket label such as `2026-12-01 13:00:00` to the unit's `t`. */
function normalizeBucket({
    x,
    unit
}: {
    readonly x: string;
    readonly unit: PublicStatsSeriesUnit;
}): string {
    return x.replace(' ', 'T').slice(0, UNIT_SLICE[unit]);
}

function toPoints({
    entries,
    unit
}: {
    readonly entries: readonly { readonly x: string; readonly y: number }[];
    readonly unit: PublicStatsSeriesUnit;
}): PublicStatsUmamiPoint[] {
    return entries.map((e) => ({ t: normalizeBucket({ x: e.x, unit }), value: e.y }));
}

/**
 * Creates the site-wide Umami stats client.
 *
 * @param input - Connection settings
 * @returns A {@link PublicStatsUmamiPort}
 */
export function createUmamiSiteStatsClient(
    input: CreateUmamiSiteStatsClientInput
): PublicStatsUmamiPort {
    const request = createUmamiRequester({
        baseUrl: input.baseUrl,
        websiteId: input.websiteId,
        apiKey: input.apiKey,
        ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
        ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {})
    });

    function range({ from, to }: { readonly from: string; readonly to: string }) {
        return {
            startAt: getUtcInstantForLocalMidnight({ date: from }).getTime(),
            endAt: getUtcInstantForLocalEndOfDay({ date: to }).getTime(),
            timezone: MARKET_TIMEZONE
        };
    }

    function scope(pathSegment: string | undefined): Record<string, string> {
        return pathSegment === undefined ? {} : { path: `c./${pathSegment}/` };
    }

    return {
        async getStats({ window, pathSegment }) {
            const stats = await request({
                path: 'stats',
                params: { ...range(window), ...scope(pathSegment) },
                schema: StatsSchema
            });
            return {
                visitors: stats.visitors,
                pageviews: stats.pageviews,
                visits: stats.visits ?? null,
                bounces: stats.bounces ?? null
            };
        },

        async getSeries({ window, unit, pathSegment }) {
            const body = await request({
                path: 'pageviews',
                params: { ...range(window), unit, ...scope(pathSegment) },
                schema: SeriesSchema
            });
            return {
                // The series counts SESSIONS (visits) per bucket, not distinct visitors: the
                // port keeps the `visitors` key, and the page says so next to the chart.
                visitors: toPoints({ entries: body.sessions ?? body.visitors ?? [], unit }),
                pageviews: toPoints({ entries: body.pageviews, unit })
            };
        },

        async getBreakdown({ window, dimension, pathSegment, limit }) {
            const rows = await request({
                path: 'metrics',
                params: {
                    ...range(window),
                    type: dimension,
                    limit: limit ?? BREAKDOWN_LIMIT,
                    ...scope(pathSegment)
                },
                schema: MetricsSchema
            });
            // Umami omits direct traffic and may send a null/empty label: neither is a row.
            return rows.flatMap((row): PublicStatsUmamiRow[] =>
                row.x !== null && row.x.trim() !== '' ? [{ key: row.x, value: row.y }] : []
            );
        },

        async getPathPageviews({ window, pathSegment }) {
            const prefix = new RegExp(`^/(es|en|pt)/${pathSegment}/`);
            let total = 0;
            for (let page = 0; page < PATH_MAX_PAGES; page++) {
                const rows = await request({
                    path: 'metrics',
                    params: {
                        ...range(window),
                        type: 'path',
                        limit: PATH_PAGE_SIZE,
                        offset: page * PATH_PAGE_SIZE
                    },
                    schema: MetricsSchema
                });
                for (const row of rows) {
                    if (row.x !== null && prefix.test(row.x)) total += row.y;
                }
                if (rows.length < PATH_PAGE_SIZE) break;
            }
            return total;
        }
    };
}
