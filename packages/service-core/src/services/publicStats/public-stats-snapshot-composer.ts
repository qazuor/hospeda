/**
 * @file public-stats-snapshot-composer.ts
 * @description Composes the 28 snapshot rows of a day (4 scopes x 7 ranges) from
 * Umami and the DB (HOS-3217 §6.6). Pure orchestration over ports.
 *
 * - Unique visitors are not additive, so every (scope, range) asks Umami for its
 *   own window and nothing is summed from daily rows (AC-3).
 * - Failure rule (D-2): a Umami read that still fails after the retries aborts
 *   the whole composition; the caller writes nothing and keeps the last snapshot.
 *   The only tolerated failure is a REJECTED vertical `path` filter (HTTP 4xx or a
 *   shape mismatch): that scope then publishes pageviews from the per-path
 *   breakdown, omits `visitors`, its series and its breakdowns, and the loss is
 *   logged once. A filter that is accepted but ignored (a vertical equal to the
 *   whole site) is treated the same way.
 * - Concurrency is bounded and each read retries twice with a short wait.
 */

import {
    normalizeArgentineProvinceCode,
    PUBLIC_STATS_MAX_ROWS,
    PUBLIC_STATS_SCOPES,
    type PublicStatsRangeWindow,
    type PublicStatsScope,
    type PublicStatsSnapshotMetrics,
    type PublicStatsSnapshotRowInput,
    type PublicStatsTrackingModeEntry,
    type TrackingMode
} from '@repo/schemas';
import type {
    PublicStatsDayWindow,
    PublicStatsDbMetrics,
    PublicStatsDbPort,
    PublicStatsSeriesUnit,
    PublicStatsUmamiPort
} from './public-stats-ports.js';
import { PUBLIC_STATS_RANGE_GRANULARITY, resolvePublicStatsRanges } from './public-stats-ranges.js';
import { fillSeries } from './public-stats-series.js';

/** First path segment of each vertical's public pages (all three languages share it). */
export const PUBLIC_STATS_VERTICAL_SEGMENTS = {
    accommodation: 'alojamientos',
    venue: 'comer-y-salir',
    experience: 'experiencias'
} as const;

/** Reads in flight at once against Umami. */
export const PUBLIC_STATS_UMAMI_CONCURRENCY = 4;
/** Retries per read after the first attempt. */
export const PUBLIC_STATS_UMAMI_RETRIES = 2;

/** Prefix of the per-run probe segment (the rest is a random UUID). */
export const PUBLIC_STATS_PROBE_PREFIX = '__probe_';

/**
 * Share of the whole site's pageviews at or above which the probe path is taken
 * to have been ignored by the filter. Umami's collect endpoint is public, so
 * anybody can add a few hits to a guessable path: a handful of hits never counts
 * as "ignored", only a probe that mirrors the site does.
 */
export const PUBLIC_STATS_PROBE_IGNORED_SHARE = 0.9;

/** Builds a fresh, unguessable probe segment. */
export function buildProbeSegment(): string {
    return `${PUBLIC_STATS_PROBE_PREFIX}${crypto.randomUUID()}__`;
}

/**
 * Carries the tracking-mode history forward: appends the mode in force when it
 * differs from the last recorded one.
 *
 * @param input.previous - History of the previous snapshot
 * @param input.current - Mode in force now and since when
 */
export function extendTrackingHistory({
    previous,
    current
}: {
    readonly previous: readonly PublicStatsTrackingModeEntry[];
    readonly current: { readonly mode: TrackingMode; readonly since: Date | null };
}): PublicStatsTrackingModeEntry[] {
    const history: PublicStatsTrackingModeEntry[] = [...previous];
    const last = history[history.length - 1];
    if (last === undefined || last.mode !== current.mode) {
        history.push({
            mode: current.mode,
            since: current.since ? current.since.toISOString() : null
        });
    }
    return history;
}

/** Raised when the snapshot cannot be composed; nothing must be written. */
export class PublicStatsSnapshotError extends Error {
    /** @param message - Cause, never containing a credential. */
    constructor(message: string, options?: { readonly cause?: unknown }) {
        super(message, options);
        this.name = 'PublicStatsSnapshotError';
    }
}

/** Minimal logger the composer needs. */
export interface PublicStatsComposerLogger {
    /** Warning line. */
    warn(data: Record<string, unknown>, message: string): void;
}

/** Input of {@link composePublicStatsSnapshot}. */
export interface ComposePublicStatsSnapshotInput {
    /** Instant of the run. */
    readonly now: Date;
    /** Umami port. */
    readonly umami: PublicStatsUmamiPort;
    /** DB port. */
    readonly db: PublicStatsDbPort;
    /** Tracking mode in force and since when (HOS-3216). */
    readonly trackingMode: { readonly mode: TrackingMode; readonly since: Date | null };
    /** Mode history of the previous snapshot, to carry forward. */
    readonly previousHistory: readonly PublicStatsTrackingModeEntry[];
    /** Logger. */
    readonly logger: PublicStatsComposerLogger;
    /** Wait between retries; injectable so tests do not sleep. */
    readonly sleep?: (ms: number) => Promise<void>;
    /** Probe segment of this run; defaults to a random one. Injectable for tests. */
    readonly probeSegment?: string;
}

/** Result of {@link composePublicStatsSnapshot}. */
export interface ComposedPublicStatsSnapshot {
    /** Last full market day. */
    readonly snapshotDate: string;
    /** The 28 rows. */
    readonly rows: readonly PublicStatsSnapshotRowInput[];
    /** Scopes whose `path` filter was unreliable (they publish pageviews only). */
    readonly degradedScopes: readonly PublicStatsScope[];
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** True when a Umami error means "this request shape was refused", not an outage. */
export function isRejectedFilterError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const { kind, status } = error as { kind?: unknown; status?: unknown };
    if (kind === 'schema') return true;
    return kind === 'http' && typeof status === 'number' && status >= 400 && status < 500;
}

/**
 * Classifies a referrer domain into a plain-language channel.
 *
 * @param input.domain - Referrer host as Umami reports it
 * @returns `search`, `social`, `referral` or `direct` (own domain)
 */
export function classifyReferrer({
    domain
}: {
    readonly domain: string;
}): 'search' | 'social' | 'referral' | 'direct' {
    const host = domain.toLowerCase();
    if (host.includes('hospeda')) return 'direct';
    if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia|yandex|baidu|brave)\./.test(`${host}.`))
        return 'search';
    if (
        /(^|\.)(facebook|instagram|twitter|linkedin|tiktok|youtube|pinterest|reddit|whatsapp|telegram|threads)\./.test(
            `${host}.`
        ) ||
        host === 't.co' ||
        host === 'x.com' ||
        host === 'wa.me' ||
        host === 'lnkd.in' ||
        host === 'fb.me' ||
        host === 'l.instagram.com'
    ) {
        return 'social';
    }
    return 'referral';
}

/**
 * Ranked rows of a count map: positive values only, highest first, ties by key.
 *
 * @param rows - Counts by key
 * @param limit - Rows kept (the public list keeps {@link PUBLIC_STATS_MAX_ROWS})
 */
export function topRows(
    rows: ReadonlyMap<string, number>,
    limit: number = PUBLIC_STATS_MAX_ROWS
): { key: string; value: number }[] {
    return [...rows.entries()]
        .filter(([, value]) => value > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([key, value]) => ({ key, value }));
}

function sumInto(map: Map<string, number>, key: string, value: number): void {
    map.set(key, (map.get(key) ?? 0) + value);
}

/** Channel rows from referrer rows plus the direct remainder. */
export function buildChannelRows({
    referrers,
    visits,
    limit
}: {
    readonly referrers: readonly { readonly key: string; readonly value: number }[];
    readonly visits: number | null;
    readonly limit?: number;
}): { key: string; value: number }[] {
    const channels = new Map<string, number>();
    let referred = 0;
    for (const row of referrers) {
        referred += row.value;
        sumInto(channels, classifyReferrer({ domain: row.key }), row.value);
    }
    // Umami omits direct traffic from `metrics`; what is left is direct. Units, stated
    // honestly: `visits` counts sessions, and a referrer row counts the pageviews that
    // arrived with an external referrer, which is almost always the landing pageview
    // of a visit (internal navigation carries no external referrer). So the difference
    // approximates direct VISITS; it is not an exact visitor count, and the channel
    // rows are published only as shares of this total. To confirm on the staging smoke.
    if (visits !== null) {
        const ownDomain = channels.get('direct') ?? 0;
        channels.set('direct', ownDomain + Math.max(0, visits - referred));
    }
    return topRows(channels, limit);
}

/** Region rows: Argentine provinces under their ISO key `AR-X`, or the raw rows when none match. */
export function buildRegionRows({
    regions,
    limit
}: {
    readonly regions: readonly { readonly key: string; readonly value: number }[];
    readonly limit?: number;
}): { key: string; value: number }[] {
    const provinces = new Map<string, number>();
    for (const row of regions) {
        const code = normalizeArgentineProvinceCode({ region: row.key });
        if (code !== null) sumInto(provinces, `AR-${code}`, row.value);
    }
    if (provinces.size > 0) return topRows(provinces, limit);
    return topRows(new Map(regions.map((r) => [r.key, r.value])), limit);
}

/**
 * True when the month `label` (`YYYY-MM`) ended on or before `snapshotDate`.
 *
 * @param label - Month label
 * @param snapshotDate - `YYYY-MM-DD` the month must have ended by
 */
export function isClosedMonthEnd(label: string, snapshotDate: string): boolean {
    // A month is closed when it ended before the snapshot day, or on it.
    const y = Number(label.slice(0, 4));
    const m = Number(label.slice(5, 7));
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthEnd = `${label}-${String(lastDay).padStart(2, '0')}`;
    return monthEnd <= snapshotDate;
}

/**
 * Runs `fn` over `items` with at most `limit` in flight; the first failure stops
 * the rest and is rethrown. Results keep the input order.
 */
export async function mapWithConcurrency<T, R>({
    items,
    limit,
    fn
}: {
    readonly items: readonly T[];
    readonly limit: number;
    readonly fn: (item: T) => Promise<R>;
}): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let next = 0;
    let failure: unknown;
    let failed = false;
    async function worker(): Promise<void> {
        while (!failed) {
            const index = next++;
            if (index >= items.length) return;
            try {
                results[index] = await fn(items[index] as T);
            } catch (error) {
                failed = true;
                failure = error;
                return;
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    if (failed) throw failure;
    return results;
}

/**
 * Composes the day's snapshot rows.
 *
 * @param input - See {@link ComposePublicStatsSnapshotInput}
 * @returns The rows and the degraded scopes
 * @throws {PublicStatsSnapshotError} When a Umami read fails for good, or the DB fails
 */
export async function composePublicStatsSnapshot(
    input: ComposePublicStatsSnapshotInput
): Promise<ComposedPublicStatsSnapshot> {
    const { umami, db, logger } = input;
    const sleep = input.sleep ?? wait;
    const { snapshotDate, ranges } = resolvePublicStatsRanges({ now: input.now });

    async function guarded<T>(
        label: string,
        read: () => Promise<T>,
        isFinal: (error: unknown) => boolean = () => false
    ): Promise<T> {
        let lastError: unknown;
        for (let attempt = 0; attempt <= PUBLIC_STATS_UMAMI_RETRIES; attempt++) {
            try {
                return await read();
            } catch (error) {
                lastError = error;
                if (isFinal(error)) break;
                if (attempt < PUBLIC_STATS_UMAMI_RETRIES) await sleep(250 * (attempt + 1));
            }
        }
        const reason = lastError instanceof Error ? lastError.message : 'unknown error';
        throw new PublicStatsSnapshotError(
            `Umami read "${label}" failed after retries: ${reason}`,
            {
                cause: lastError
            }
        );
    }

    const degraded = new Set<PublicStatsScope>();

    /**
     * Decides ONCE per run whether the vertical path filter can be trusted, with a
     * single probe before any fan-out, so one snapshot never mixes degraded and
     * non-degraded ranges. On the widest range it asks for a random per-run path
     * that no page has, and for the whole site. A working filter answers 0 (or
     * noise far below the site); an ignored one answers about the site's pageviews
     * (at least {@link PUBLIC_STATS_PROBE_IGNORED_SHARE} of it). The probe path is
     * random so nobody can poison it ahead of time, and a few stray hits never
     * flip the decision. A 4xx or schema error means the filter is rejected. A
     * transient failure is a normal retried read failure (the run aborts).
     */
    async function probePathFilter(): Promise<boolean> {
        const widest = ranges.find((r) => r.key === 'last12m') ?? ranges[ranges.length - 1];
        if (!widest) return true;
        const window = { from: widest.from, to: widest.to };
        const probeSegment = input.probeSegment ?? buildProbeSegment();
        try {
            const probe = await guarded(
                'probe path filter',
                () => umami.getStats({ window, pathSegment: probeSegment }),
                isRejectedFilterError
            );
            if (probe.pageviews === 0) return true;
            const site = await guarded('probe site total', () => umami.getStats({ window }));
            return !(
                site.pageviews > 0 &&
                probe.pageviews >= site.pageviews * PUBLIC_STATS_PROBE_IGNORED_SHARE
            );
        } catch (error) {
            const cause = error instanceof PublicStatsSnapshotError ? error.cause : error;
            if (isRejectedFilterError(cause)) return false;
            throw error;
        }
    }

    async function umamiMetrics({
        scope,
        range
    }: {
        readonly scope: PublicStatsScope;
        readonly range: PublicStatsRangeWindow;
    }): Promise<Partial<PublicStatsSnapshotMetrics>> {
        const window: PublicStatsDayWindow = { from: range.from, to: range.to };
        const unit: PublicStatsSeriesUnit = PUBLIC_STATS_RANGE_GRANULARITY[range.key];
        const segment = scope === 'all' ? undefined : PUBLIC_STATS_VERTICAL_SEGMENTS[scope];
        const pathArg = segment === undefined ? {} : { pathSegment: segment };
        const label = `${scope}/${range.key}`;

        const fallback = async (): Promise<Partial<PublicStatsSnapshotMetrics>> => {
            const pageviews = await guarded(`${label} path pageviews`, () =>
                umami.getPathPageviews({ window, pathSegment: segment as string })
            );
            return { pageviews: { value: pageviews, points: [] } };
        };

        if (segment !== undefined && degraded.has(scope)) return fallback();

        const stats = await guarded(`${label} stats`, () => umami.getStats({ window, ...pathArg }));
        {
            const [series, countries, regions, devices, referrers] = await Promise.all([
                guarded(`${label} series`, () => umami.getSeries({ window, unit, ...pathArg })),
                guarded(`${label} country`, () =>
                    umami.getBreakdown({ window, dimension: 'country', ...pathArg })
                ),
                guarded(`${label} region`, () =>
                    umami.getBreakdown({ window, dimension: 'region', ...pathArg })
                ),
                guarded(`${label} device`, () =>
                    umami.getBreakdown({ window, dimension: 'device', ...pathArg })
                ),
                guarded(`${label} referrer`, () =>
                    umami.getBreakdown({ window, dimension: 'referrer', ...pathArg })
                )
            ]);
            return {
                visitors: {
                    value: stats.visitors,
                    points: fillSeries({ window, unit, points: series.visitors })
                },
                pageviews: {
                    value: stats.pageviews,
                    points: fillSeries({ window, unit, points: series.pageviews })
                },
                countries: { rows: topRows(new Map(countries.map((r) => [r.key, r.value]))) },
                regions: { rows: buildRegionRows({ regions }) },
                devices: { rows: topRows(new Map(devices.map((r) => [r.key, r.value]))) },
                channels: { rows: buildChannelRows({ referrers, visits: stats.visits }) }
            };
        }
    }

    async function seasonality(
        scope: PublicStatsScope
    ): Promise<{ points: { t: string; value: number }[] } | undefined> {
        if (degraded.has(scope)) return undefined;
        const segment = scope === 'all' ? undefined : PUBLIC_STATS_VERTICAL_SEGMENTS[scope];
        const y = Number(snapshotDate.slice(0, 4)) - 2;
        const window = { from: `${y}-${snapshotDate.slice(5, 7)}-01`, to: snapshotDate };
        const series = await guarded(`${scope} seasonality`, () =>
            umami.getSeries({
                window,
                unit: 'month',
                ...(segment === undefined ? {} : { pathSegment: segment })
            })
        );
        const points = fillSeries({ window, unit: 'month', points: series.visitors }).filter((p) =>
            isClosedMonthEnd(p.t, snapshotDate)
        );
        return { points };
    }

    function dbMetrics(
        m: PublicStatsDbMetrics,
        scope: PublicStatsScope
    ): Partial<PublicStatsSnapshotMetrics> {
        return {
            publishedListings: { value: m.publishedListings },
            inquiries: { value: m.inquiries.value, points: [...m.inquiries.points] },
            contactClicks: {
                value: m.contactClicks.rows.reduce((acc, r) => acc + r.value, 0),
                rows: [...m.contactClicks.rows],
                ...(m.contactClicks.granularity ? { granularity: m.contactClicks.granularity } : {})
            },
            publishedReviews: { value: m.publishedReviews },
            ...(scope === 'all'
                ? {
                      topDestinations: {
                          rows: [...m.topDestinations.rows],
                          ...(m.topDestinations.granularity
                              ? { granularity: m.topDestinations.granularity }
                              : {})
                      }
                  }
                : {}),
            topCategories: {
                rows: [...m.topCategories.rows],
                ...(m.topCategories.granularity ? { granularity: m.topCategories.granularity } : {})
            }
        };
    }

    const history = extendTrackingHistory({
        previous: input.previousHistory,
        current: input.trackingMode
    });

    const seasonalityByScope = new Map<
        PublicStatsScope,
        { points: { t: string; value: number }[] } | undefined
    >();
    const rows: PublicStatsSnapshotRowInput[] = [];

    async function buildRow(job: {
        scope: PublicStatsScope;
        range: PublicStatsRangeWindow;
    }): Promise<void> {
        const { scope, range } = job;
        const unit = PUBLIC_STATS_RANGE_GRANULARITY[range.key];
        const [umamiPart, dbPart] = await Promise.all([
            umamiMetrics({ scope, range }),
            db.readMetrics({ scope, range, unit })
        ]);
        const metrics: PublicStatsSnapshotMetrics = { ...umamiPart, ...dbMetrics(dbPart, scope) };
        if (range.key === 'last12m' || range.key === 'thisYear') {
            const s = seasonalityByScope.get(scope);
            if (s && !degraded.has(scope)) metrics.seasonality = s;
        }
        rows.push({
            snapshotDate,
            scope,
            range,
            trackingMode: input.trackingMode.mode,
            trackingModeSince: input.trackingMode.since
                ? input.trackingMode.since.toISOString()
                : null,
            trackingModeHistory: history,
            metrics
        });
    }

    try {
        // One decision for the whole run, before anything is composed.
        if (!(await probePathFilter())) {
            for (const scope of ['accommodation', 'venue', 'experience'] as const) {
                degraded.add(scope);
            }
            logger.warn(
                { scopes: [...degraded] },
                'Umami path filter unreliable (rejected or ignored): verticals publish pageviews only, visitors omitted'
            );
        }
        // Phase 1: the whole site.
        for (const scope of PUBLIC_STATS_SCOPES) seasonalityByScope.set(scope, undefined);
        seasonalityByScope.set('all', await seasonality('all'));
        await mapWithConcurrency({
            items: ranges.map((range) => ({ scope: 'all' as const, range })),
            limit: PUBLIC_STATS_UMAMI_CONCURRENCY,
            fn: buildRow
        });
        // Phase 2: the verticals.
        for (const scope of ['accommodation', 'venue', 'experience'] as const) {
            seasonalityByScope.set(scope, await seasonality(scope));
        }
        await mapWithConcurrency({
            items: (['accommodation', 'venue', 'experience'] as const).flatMap((scope) =>
                ranges.map((range) => ({ scope, range }))
            ),
            limit: PUBLIC_STATS_UMAMI_CONCURRENCY,
            fn: buildRow
        });
    } catch (error) {
        if (error instanceof PublicStatsSnapshotError) throw error;
        const reason = error instanceof Error ? error.message : 'unknown error';
        throw new PublicStatsSnapshotError(`Snapshot composition failed: ${reason}`);
    }

    rows.sort(
        (a, b) =>
            PUBLIC_STATS_SCOPES.indexOf(a.scope) - PUBLIC_STATS_SCOPES.indexOf(b.scope) ||
            ranges.findIndex((r) => r.key === a.range.key) -
                ranges.findIndex((r) => r.key === b.range.key)
    );
    return { snapshotDate, rows, degradedScopes: [...degraded] };
}
