/**
 * @file public-stats-series.ts
 * @description Series helpers of the public stats snapshot (HOS-3217): bucket
 * labels of a window and zero-filling, so a day with no traffic is a 0 on the
 * chart and not a hole. Umami and the DB both report only buckets with data.
 */

import type { PublicStatsDayWindow, PublicStatsSeriesUnit } from './public-stats-ports.js';
import { addDays } from './public-stats-ranges.js';

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * Bucket labels of a window, oldest first, in the same format Umami and the DB
 * use: `YYYY-MM-DDTHH` (hour), `YYYY-MM-DD` (day) or `YYYY-MM` (month).
 * `hour` expects a single-day window and yields its 24 hours.
 *
 * @param input.window - Day window
 * @param input.unit - Bucket size
 */
export function bucketLabels({
    window,
    unit
}: {
    readonly window: PublicStatsDayWindow;
    readonly unit: PublicStatsSeriesUnit;
}): string[] {
    if (unit === 'hour') {
        return Array.from({ length: 24 }, (_, h) => `${window.from}T${pad(h)}`);
    }
    if (unit === 'day') {
        const labels: string[] = [];
        for (let day = window.from; day <= window.to; day = addDays({ date: day, days: 1 })) {
            labels.push(day);
        }
        return labels;
    }
    const labels: string[] = [];
    let y = Number(window.from.slice(0, 4));
    let m = Number(window.from.slice(5, 7));
    const last = window.to.slice(0, 7);
    for (;;) {
        const label = `${y}-${pad(m)}`;
        if (label > last) break;
        labels.push(label);
        m += 1;
        if (m > 12) {
            m = 1;
            y += 1;
        }
    }
    return labels;
}

/**
 * Returns one point per bucket of the window, with 0 where the source had none.
 * A source bucket outside the window is dropped.
 *
 * @param input.window - Day window
 * @param input.unit - Bucket size
 * @param input.points - Points as the source reported them
 */
export function fillSeries({
    window,
    unit,
    points
}: {
    readonly window: PublicStatsDayWindow;
    readonly unit: PublicStatsSeriesUnit;
    readonly points: readonly { readonly t: string; readonly value: number }[];
}): { t: string; value: number }[] {
    const byBucket = new Map<string, number>();
    for (const p of points) byBucket.set(p.t, (byBucket.get(p.t) ?? 0) + p.value);
    return bucketLabels({ window, unit }).map((t) => ({ t, value: byBucket.get(t) ?? 0 }));
}
