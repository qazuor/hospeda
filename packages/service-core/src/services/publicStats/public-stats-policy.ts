/**
 * @file public-stats-policy.ts
 * @description The ONE function that decides what the public sales stats page may
 * show (HOS-3217 §6.5). It is pure: raw snapshot metrics + the admin config in,
 * the public shape out. The public endpoint and the admin preview both call it,
 * so what the admin previews is what the visitor gets (Single Source of Truth).
 *
 * Rules, in order, per metric:
 * 1. `visible !== true` (including no config entry): the key does not exist.
 * 2. With `roundValues`, every integer keeps its two first significant figures,
 *    rounded DOWN, and values under 100 stay exact. The exact value never leaves.
 * 3. With `hideBelowMinimum`, the PUBLISHED (rounded) header value under the
 *    metric's minimum hides the metric; every point or row under it is dropped.
 *    The comparison is against the published value so no number under the
 *    minimum can appear even through rounding.
 * 4. A metric left with no rows is hidden; never an empty table.
 * 5. `seasonality` needs 12 closed months with data.
 *
 * `sharePct` is computed BEFORE rounding and before rows are dropped, over the
 * exact total of the metric's raw rows.
 */

import type {
    PublicStatMetricKey,
    PublicStatsConfigValue,
    PublicStatsLatestResponse,
    PublicStatsPublicMetric,
    PublicStatsPublicResponse,
    PublicStatsPublicScope,
    PublicStatsScope,
    PublicStatsSnapshotMetrics
} from '@repo/schemas';
import { PUBLIC_STATS_SCOPES } from '@repo/schemas';

/** Months of data the seasonality chart needs before it is shown (R-6). */
export const SEASONALITY_MIN_MONTHS = 12;

/**
 * Keeps the two first significant figures of an integer, rounding down.
 * Values under 100 are returned as is. Integer arithmetic on the digit count:
 * `log10` would turn 1.000 into 2,9999... (HOS-3217 D-7).
 *
 * @example
 * roundDownTwoSignificant({ value: 2347 }) // 2300
 * roundDownTwoSignificant({ value: 99 })   // 99
 */
export function roundDownTwoSignificant({ value }: { readonly value: number }): number {
    if (value < 100) return value;
    const digits = String(Math.floor(value)).length;
    const step = 10 ** (digits - 2);
    return Math.floor(value / step) * step;
}

interface Ctx {
    readonly minimum: number;
    readonly hideBelowMinimum: boolean;
    readonly roundValues: boolean;
}

/** Published form of a number: the value to show and whether rounding changed it. */
function publish({ ctx, value }: { readonly ctx: Ctx; readonly value: number }): {
    readonly value: number;
    readonly approximate: true | undefined;
} {
    if (!ctx.roundValues) return { value, approximate: undefined };
    const rounded = roundDownTwoSignificant({ value });
    return { value: rounded, approximate: rounded === value ? undefined : true };
}

function passes({ ctx, value }: { readonly ctx: Ctx; readonly value: number }): boolean {
    return !ctx.hideBelowMinimum || value >= ctx.minimum;
}

function sum(values: readonly number[]): number {
    return values.reduce((acc, v) => acc + v, 0);
}

function publishPoints({
    ctx,
    points
}: {
    readonly ctx: Ctx;
    readonly points: readonly { readonly t: string; readonly value: number }[];
}) {
    const out: { t: string; value: number; approximate?: true }[] = [];
    for (const point of points) {
        const p = publish({ ctx, value: point.value });
        if (!passes({ ctx, value: p.value })) continue;
        out.push(
            p.approximate
                ? { t: point.t, value: p.value, approximate: true }
                : { t: point.t, value: p.value }
        );
    }
    return out;
}

function publishRows({
    ctx,
    rows
}: {
    readonly ctx: Ctx;
    readonly rows: readonly { readonly key: string; readonly value: number }[];
}) {
    // Shares are taken over the rows that are PUBLISHED (they pass the minimum), never
    // over the whole: a share over a total that includes hidden rows would let the
    // reader infer them from the remainder. Rounding the value comes after.
    const published = rows.flatMap((row) => {
        const p = publish({ ctx, value: row.value });
        return passes({ ctx, value: p.value }) ? [{ row, p }] : [];
    });
    const publishedTotal = sum(published.map(({ row }) => row.value));
    return published.map(({ row, p }) => {
        const sharePct = publishedTotal === 0 ? 0 : Math.round((row.value / publishedTotal) * 100);
        return p.approximate
            ? { key: row.key, value: p.value, sharePct, approximate: true as const }
            : { key: row.key, value: p.value, sharePct };
    });
}

type SeriesLike = {
    readonly value: number;
    readonly points: readonly { readonly t: string; readonly value: number }[];
};
type RowsLike = {
    readonly rows: readonly { readonly key: string; readonly value: number }[];
    readonly granularity?: 'day' | 'month' | undefined;
};

function applyNumberWithSeries({
    ctx,
    raw
}: {
    readonly ctx: Ctx;
    readonly raw: SeriesLike;
}): PublicStatsPublicMetric | null {
    const head = publish({ ctx, value: raw.value });
    if (!passes({ ctx, value: head.value })) return null;
    const points = publishPoints({ ctx, points: raw.points });
    return {
        value: head.value,
        ...(head.approximate ? { approximate: true as const } : {}),
        ...(points.length > 0 ? { points } : {})
    };
}

function applyRows({
    ctx,
    raw
}: {
    readonly ctx: Ctx;
    readonly raw: RowsLike;
}): PublicStatsPublicMetric | null {
    const head = publish({ ctx, value: sum(raw.rows.map((r) => r.value)) });
    if (!passes({ ctx, value: head.value })) return null;
    const rows = publishRows({ ctx, rows: raw.rows });
    if (rows.length === 0) return null;
    return { rows, ...(raw.granularity ? { granularity: raw.granularity } : {}) };
}

function applyOne({
    key,
    metrics,
    ctx
}: {
    readonly key: PublicStatMetricKey;
    readonly metrics: PublicStatsSnapshotMetrics;
    readonly ctx: Ctx;
}): PublicStatsPublicMetric | null {
    switch (key) {
        case 'visitors':
        case 'pageviews':
        case 'inquiries': {
            const raw = metrics[key];
            return raw ? applyNumberWithSeries({ ctx, raw }) : null;
        }
        case 'countries':
        case 'regions':
        case 'devices':
        case 'channels':
        case 'topDestinations':
        case 'topCategories': {
            const raw = metrics[key];
            return raw ? applyRows({ ctx, raw }) : null;
        }
        case 'publishedListings':
        case 'publishedReviews': {
            const raw = metrics[key];
            if (!raw) return null;
            const head = publish({ ctx, value: raw.value });
            if (!passes({ ctx, value: head.value })) return null;
            return {
                value: head.value,
                ...(head.approximate ? { approximate: true as const } : {})
            };
        }
        case 'contactClicks': {
            const raw = metrics.contactClicks;
            if (!raw) return null;
            const head = publish({ ctx, value: raw.value });
            if (!passes({ ctx, value: head.value })) return null;
            const rows = publishRows({ ctx, rows: raw.rows });
            return {
                value: head.value,
                ...(head.approximate ? { approximate: true as const } : {}),
                ...(rows.length > 0 ? { rows } : {}),
                ...(raw.granularity ? { granularity: raw.granularity } : {})
            };
        }
        case 'seasonality': {
            const raw = metrics.seasonality;
            if (!raw) return null;
            const monthsWithData = raw.points.filter((p) => p.value > 0).length;
            if (monthsWithData < SEASONALITY_MIN_MONTHS) return null;
            const head = publish({ ctx, value: sum(raw.points.map((p) => p.value)) });
            if (!passes({ ctx, value: head.value })) return null;
            const points = publishPoints({ ctx, points: raw.points });
            return points.length > 0 ? { points } : null;
        }
        default: {
            const exhaustive: never = key;
            return exhaustive;
        }
    }
}

/**
 * Filters and rounds the raw metrics of ONE scope.
 *
 * @param input.metrics - Raw metrics of a snapshot row
 * @param input.config - The admin config (a missing entry means hidden)
 * @returns The published metrics; a hidden metric has no key
 */
export function applyPublicStatsPolicyToScope({
    metrics,
    config
}: {
    readonly metrics: PublicStatsSnapshotMetrics;
    readonly config: PublicStatsConfigValue;
}): PublicStatsPublicScope {
    const out: Record<string, PublicStatsPublicMetric> = {};
    for (const key of Object.keys(metrics) as PublicStatMetricKey[]) {
        const entry = config.metrics[key];
        if (entry?.visible !== true) continue;
        const ctx: Ctx = {
            minimum: entry.minimum,
            hideBelowMinimum: config.hideBelowMinimum,
            roundValues: config.roundValues
        };
        const published = applyOne({ key, metrics, ctx });
        if (published) out[key] = published;
    }
    return out as PublicStatsPublicScope;
}

/**
 * Turns the raw latest snapshot of a range into the public response
 * (HOS-3217 §6.5). A scope with nothing visible is left out. With no snapshot
 * the answer is the empty state `{ snapshotDate: null, scopes: {} }`.
 *
 * @param input.snapshot - Raw (exact, unfiltered) latest snapshot of a range
 * @param input.config - The admin config
 * @returns The body the public endpoint serves and the admin previews
 */
export function applyPublicStatsPolicy({
    snapshot,
    config
}: {
    readonly snapshot: PublicStatsLatestResponse;
    readonly config: PublicStatsConfigValue;
}): PublicStatsPublicResponse {
    if (snapshot.snapshotDate === null) return { snapshotDate: null, scopes: {} };

    const scopes: Partial<Record<PublicStatsScope, PublicStatsPublicScope>> = {};
    for (const scope of PUBLIC_STATS_SCOPES) {
        const raw = snapshot.scopes[scope];
        if (!raw) continue;
        const published = applyPublicStatsPolicyToScope({ metrics: raw, config });
        if (Object.keys(published).length > 0) scopes[scope] = published;
    }

    return {
        snapshotDate: snapshot.snapshotDate,
        ...(snapshot.generatedAt ? { generatedAt: snapshot.generatedAt } : {}),
        ...(snapshot.range ? { range: snapshot.range } : {}),
        ...(snapshot.trackingModeHistory
            ? { trackingModeHistory: snapshot.trackingModeHistory }
            : {}),
        scopes
    };
}
