/**
 * @file public-stats-composer-rows.ts
 * @description Pure row builders and small helpers of the snapshot composer
 * (HOS-3217): referrer classification, ranked rows, region and channel rows,
 * the tracking-mode history and the bounded-concurrency map. Split out of
 * `public-stats-snapshot-composer.ts` to keep both files under the size limit;
 * the composer re-exports every name, so importers are unaffected.
 */

import {
    normalizeArgentineProvinceCode,
    PUBLIC_STATS_MAX_ROWS,
    type PublicStatsTrackingModeEntry,
    type TrackingMode
} from '@repo/schemas';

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
