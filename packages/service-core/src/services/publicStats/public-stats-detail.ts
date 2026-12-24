/**
 * @file public-stats-detail.ts
 * @description Live composition of the detailed stats mode (HOS-3217 F2, §6.12).
 *
 * Unlike the daily snapshot this runs on request, for ONE scope and a free
 * window, straight against Umami and the DB. Values are EXACT: no config, no
 * minimum, no rounding. There is no retry (a person is waiting): a Umami failure
 * is a {@link PublicStatsDetailUnavailableError} the route maps to 503.
 *
 * A vertical's unique-visitor `path` filter is probed once per query, the same
 * way the snapshot does it; when it is unreliable the vertical answers
 * pageviews only and `degraded` is true.
 */

import type {
    PublicStatsDetailMetric,
    PublicStatsDetailMetricKey,
    PublicStatsDetailResponse,
    PublicStatsScope,
    PublicStatsTrackingModeEntry
} from '@repo/schemas';
import { sanitizePathRows } from './public-stats-paths.js';
import type {
    PublicStatsDayWindow,
    PublicStatsSeriesUnit,
    PublicStatsUmamiPort
} from './public-stats-ports.js';
import { addDays, countWindowDays } from './public-stats-ranges.js';
import { fillSeries } from './public-stats-series.js';
import {
    buildChannelRows,
    buildProbeSegment,
    buildRegionRows,
    isClosedMonthEnd,
    isRejectedFilterError,
    mapWithConcurrency,
    PUBLIC_STATS_PROBE_IGNORED_SHARE,
    PUBLIC_STATS_UMAMI_CONCURRENCY,
    PUBLIC_STATS_VERTICAL_SEGMENTS,
    topRows
} from './public-stats-snapshot-composer.js';

/** Raw `path` rows read from Umami, before the public allowlist is applied. */
export const PATH_FETCH_LIMIT = 500;

/** Rows kept per ranked list of the detailed mode. */
export const PUBLIC_STATS_DETAIL_ROWS = 50;

/** DB-backed metrics of the detailed mode for one scope and window. */
export interface PublicStatsDetailDbMetrics {
    readonly publishedListings: number;
    readonly publishedListingsByType: readonly { readonly key: string; readonly value: number }[];
    readonly inquiries: {
        readonly value: number;
        readonly points: readonly { readonly t: string; readonly value: number }[];
    };
    readonly contactClicks: {
        readonly rows: readonly { readonly key: string; readonly value: number }[];
        readonly granularity: 'day' | 'month';
    };
    readonly publishedReviews: number;
    readonly topDestinations: {
        readonly rows: readonly { readonly key: string; readonly value: number }[];
        readonly granularity: 'day' | 'month';
    };
    readonly topCategories: {
        readonly rows: readonly { readonly key: string; readonly value: number }[];
        readonly granularity: 'day' | 'month';
    };
}

/** DB reads of the detailed mode. */
export interface PublicStatsDetailDbPort {
    /** All DB metrics of a scope for a free window. */
    readDetail(input: {
        readonly scope: PublicStatsScope;
        readonly window: PublicStatsDayWindow;
        readonly unit: PublicStatsSeriesUnit;
    }): Promise<PublicStatsDetailDbMetrics>;
}

/** Raised when Umami cannot answer the live query. Carries no upstream detail. */
export class PublicStatsDetailUnavailableError extends Error {
    constructor(options?: { readonly cause?: unknown }) {
        super('Statistics are temporarily unavailable', options);
        this.name = 'PublicStatsDetailUnavailableError';
    }
}

/**
 * Series bucket for a free window: hours for a single day, days up to 120, months
 * beyond (a year of daily points would be unreadable).
 *
 * @param input.from - First day
 * @param input.to - Last day
 */
export function pickDetailUnit({
    from,
    to
}: {
    readonly from: string;
    readonly to: string;
}): PublicStatsSeriesUnit {
    const days = countWindowDays({ from, to });
    if (days <= 1) return 'hour';
    return days <= 120 ? 'day' : 'month';
}

type Rows = readonly { readonly key: string; readonly value: number }[];

/** Rows with their exact share of the list total (integer percent). */
function withShare(rows: Rows): PublicStatsDetailMetric['rows'] {
    const total = rows.reduce((acc, r) => acc + r.value, 0);
    return rows.slice(0, PUBLIC_STATS_DETAIL_ROWS).map((r) => ({
        key: r.key,
        value: r.value,
        sharePct: total === 0 ? 0 : Math.round((r.value / total) * 100)
    }));
}

function rowsMetric(rows: Rows, granularity?: 'day' | 'month'): PublicStatsDetailMetric | null {
    const shown = withShare(rows);
    if (!shown || shown.length === 0) return null;
    return { rows: shown, ...(granularity ? { granularity } : {}) };
}

function set(
    metrics: Partial<Record<PublicStatsDetailMetricKey, PublicStatsDetailMetric>>,
    key: PublicStatsDetailMetricKey,
    metric: PublicStatsDetailMetric | null
): void {
    if (metric) metrics[key] = metric;
}

/** Input of {@link composePublicStatsDetail}. */
export interface ComposePublicStatsDetailInput {
    readonly scope: PublicStatsScope;
    readonly window: PublicStatsDayWindow;
    readonly now: Date;
    readonly umami: PublicStatsUmamiPort;
    readonly db: PublicStatsDetailDbPort;
    readonly trackingModeHistory: readonly PublicStatsTrackingModeEntry[];
    readonly logger: { warn(data: Record<string, unknown>, message: string): void };
    /** Probe segment; defaults to a random one. Injectable for tests. */
    readonly probeSegment?: string;
}

/**
 * Computes the detailed response for one scope and window.
 *
 * @param input - See {@link ComposePublicStatsDetailInput}
 * @throws {PublicStatsDetailUnavailableError} When a Umami read fails
 */
export async function composePublicStatsDetail(
    input: ComposePublicStatsDetailInput
): Promise<PublicStatsDetailResponse> {
    const { scope, window, umami, db } = input;
    const unit = pickDetailUnit(window);
    const segment = scope === 'all' ? undefined : PUBLIC_STATS_VERTICAL_SEGMENTS[scope];
    const pathArg = segment === undefined ? {} : { pathSegment: segment };

    async function umamiRead<T>(read: () => Promise<T>): Promise<T> {
        try {
            return await read();
        } catch (error) {
            throw new PublicStatsDetailUnavailableError({ cause: error });
        }
    }

    /** True when the vertical filter can be trusted (same decision as the snapshot). */
    async function pathFilterReliable(): Promise<boolean> {
        const probeWindow = { from: addDays({ date: window.to, days: -364 }), to: window.to };
        try {
            const probe = await umami.getStats({
                window: probeWindow,
                pathSegment: input.probeSegment ?? buildProbeSegment()
            });
            if (probe.pageviews === 0) return true;
            const site = await umami.getStats({ window: probeWindow });
            return !(
                site.pageviews > 0 &&
                probe.pageviews >= site.pageviews * PUBLIC_STATS_PROBE_IGNORED_SHARE
            );
        } catch (error) {
            if (isRejectedFilterError(error)) return false;
            throw new PublicStatsDetailUnavailableError({ cause: error });
        }
    }

    const degraded = segment !== undefined && !(await pathFilterReliable());
    if (degraded) {
        input.logger.warn({ scope }, 'Umami path filter unreliable: detail shows pageviews only');
    }

    const [dbMetrics, umamiMetrics] = await Promise.all([
        db.readDetail({ scope, window, unit }),
        composeUmamiPart()
    ]);

    async function composeUmamiPart(): Promise<
        Partial<Record<PublicStatsDetailMetricKey, PublicStatsDetailMetric>>
    > {
        const out: Partial<Record<PublicStatsDetailMetricKey, PublicStatsDetailMetric>> = {};
        if (degraded) {
            const pageviews = await umamiRead(() =>
                umami.getPathPageviews({ window, pathSegment: segment as string })
            );
            out.pageviews = { value: pageviews };
            return out;
        }
        const stats = await umamiRead(() => umami.getStats({ window, ...pathArg }));
        out.visitors = { value: stats.visitors };
        out.pageviews = { value: stats.pageviews };
        if (stats.visits !== null && stats.visits !== undefined) {
            out.visits = { value: stats.visits };
            if (stats.bounces !== null && stats.bounces !== undefined && stats.visits > 0) {
                out.bounceRate = {
                    value: Math.min(100, Math.round((stats.bounces / stats.visits) * 100))
                };
            }
        }
        const dims = [
            'country',
            'region',
            'device',
            'referrer',
            'path',
            'browser',
            'os',
            'city'
        ] as const;
        const [series, ...breakdowns] = await mapWithConcurrency({
            items: ['series', ...dims] as const,
            limit: PUBLIC_STATS_UMAMI_CONCURRENCY,
            fn: async (item) =>
                umamiRead(async () =>
                    item === 'series'
                        ? umami.getSeries({ window, unit, ...pathArg })
                        : umami.getBreakdown({
                              window,
                              dimension: item,
                              // Most rows of a page list are filtered out, so read deep.
                              ...(item === 'path' ? { limit: PATH_FETCH_LIMIT } : {}),
                              ...pathArg
                          })
                )
        });
        const byDim = new Map(dims.map((d, i) => [d, breakdowns[i] as Rows]));
        const raw = (d: (typeof dims)[number]): Rows => byDim.get(d) ?? [];
        const asMap = (rows: Rows) => new Map(rows.map((r) => [r.key, r.value]));
        const seriesData = series as Awaited<ReturnType<PublicStatsUmamiPort['getSeries']>>;
        out.visitors = {
            value: stats.visitors,
            points: fillSeries({ window, unit, points: seriesData.visitors })
        };
        out.pageviews = {
            value: stats.pageviews,
            points: fillSeries({ window, unit, points: seriesData.pageviews })
        };
        const limit = PUBLIC_STATS_DETAIL_ROWS;
        set(out, 'countries', rowsMetric(topRows(asMap(raw('country')), limit)));
        set(out, 'regions', rowsMetric(buildRegionRows({ regions: raw('region'), limit })));
        set(out, 'devices', rowsMetric(topRows(asMap(raw('device')), limit)));
        set(
            out,
            'channels',
            rowsMetric(
                buildChannelRows({
                    referrers: raw('referrer'),
                    visits: stats.visits ?? null,
                    limit
                })
            )
        );
        // Raw URLs: allowlist and merge FIRST, rank and cap after (HOS-3217 F2 security).
        set(
            out,
            'pages',
            rowsMetric(topRows(asMap(sanitizePathRows({ rows: raw('path') })), limit))
        );
        set(out, 'browsers', rowsMetric(topRows(asMap(raw('browser')), limit)));
        set(out, 'operatingSystems', rowsMetric(topRows(asMap(raw('os')), limit)));
        set(out, 'cities', rowsMetric(topRows(asMap(raw('city')), limit)));
        const seasonal = await seasonality();
        if (seasonal) out.seasonality = seasonal;
        return out;
    }

    async function seasonality(): Promise<PublicStatsDetailMetric | null> {
        const y = Number(window.to.slice(0, 4)) - 2;
        const span = { from: `${y}-${window.to.slice(5, 7)}-01`, to: window.to };
        const series = await umamiRead(() =>
            umami.getSeries({ window: span, unit: 'month', ...pathArg })
        );
        const points = fillSeries({ window: span, unit: 'month', points: series.visitors }).filter(
            (p) => isClosedMonthEnd(p.t, window.to)
        );
        // Same bar as the public mode: twelve closed months with data (R-6).
        return points.filter((p) => p.value > 0).length >= 12 ? { points } : null;
    }

    const metrics: Partial<Record<PublicStatsDetailMetricKey, PublicStatsDetailMetric>> = {
        ...umamiMetrics,
        publishedListings: { value: dbMetrics.publishedListings },
        inquiries: {
            value: dbMetrics.inquiries.value,
            points: [...dbMetrics.inquiries.points]
        },
        publishedReviews: { value: dbMetrics.publishedReviews }
    };
    const total = dbMetrics.contactClicks.rows.reduce((acc, r) => acc + r.value, 0);
    metrics.contactClicks = {
        value: total,
        ...(rowsMetric(dbMetrics.contactClicks.rows, dbMetrics.contactClicks.granularity) ?? {})
    };
    set(metrics, 'publishedListingsByType', rowsMetric(dbMetrics.publishedListingsByType));
    if (scope === 'all') {
        set(
            metrics,
            'topDestinations',
            rowsMetric(dbMetrics.topDestinations.rows, dbMetrics.topDestinations.granularity)
        );
    }
    set(
        metrics,
        'topCategories',
        rowsMetric(dbMetrics.topCategories.rows, dbMetrics.topCategories.granularity)
    );

    return {
        scope,
        from: window.from,
        to: window.to,
        unit,
        generatedAt: input.now.toISOString(),
        degraded,
        trackingModeHistory: [...input.trackingModeHistory],
        metrics
    };
}
