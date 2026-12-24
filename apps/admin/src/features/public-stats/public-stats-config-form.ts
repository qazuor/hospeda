/**
 * Pure helpers of the public stats admin form (HOS-3217 §6.8): the form holds one
 * entry per metric (a missing stored entry reads as hidden, the fail-closed
 * default) and is turned back into the stored value on save.
 */

import {
    PUBLIC_STAT_METRIC_KEYS,
    type PublicStatMetricKey,
    type PublicStatsConfigValue,
    PublicStatsConfigValueSchema,
    type PublicStatsLatestResponse
} from '@repo/schemas';

/** One metric row of the form. */
export interface PublicStatsMetricFormEntry {
    readonly visible: boolean;
    readonly minimum: number;
}

/** Form state: a full entry for EVERY metric plus the two global switches. */
export interface PublicStatsFormValues {
    readonly metrics: Readonly<Record<PublicStatMetricKey, PublicStatsMetricFormEntry>>;
    readonly hideBelowMinimum: boolean;
    readonly roundValues: boolean;
}

/**
 * Builds the form state from the stored value. A metric with no stored entry is
 * hidden with no minimum, exactly what the public endpoint does with it.
 *
 * @param input.config - Stored value, or `null` when the row was never written
 */
export function configToFormValues({
    config
}: {
    readonly config: PublicStatsConfigValue | null;
}): PublicStatsFormValues {
    const metrics = Object.fromEntries(
        PUBLIC_STAT_METRIC_KEYS.map((key) => {
            const stored = config?.metrics[key];
            return [key, { visible: stored?.visible === true, minimum: stored?.minimum ?? 0 }];
        })
    ) as Record<PublicStatMetricKey, PublicStatsMetricFormEntry>;
    return {
        metrics,
        hideBelowMinimum: config?.hideBelowMinimum ?? true,
        roundValues: config?.roundValues ?? true
    };
}

/** Result of {@link formValuesToConfig}. */
export type FormValuesToConfigResult =
    | { readonly ok: true; readonly config: PublicStatsConfigValue }
    | { readonly ok: false };

/**
 * Validates the form state against the stored schema (`safeParse`, not a
 * resolver, as everywhere in the admin).
 *
 * @param input.values - Current form state
 */
export function formValuesToConfig({
    values
}: {
    readonly values: PublicStatsFormValues;
}): FormValuesToConfigResult {
    const parsed = PublicStatsConfigValueSchema.safeParse({
        metrics: values.metrics,
        hideBelowMinimum: values.hideBelowMinimum,
        roundValues: values.roundValues
    });
    return parsed.success ? { ok: true, config: parsed.data } : { ok: false };
}

/**
 * The exact value of a metric in the `all` scope of a raw snapshot, for the
 * table. List-like metrics show their total (or the number of rows when there is
 * none) so the admin can see the order of magnitude before picking a minimum.
 *
 * @param input.snapshot - Raw latest snapshot
 * @param input.key - Metric key
 * @returns The number to show, or `null` when the snapshot has no such metric
 */
export function exactValueOf({
    snapshot,
    key
}: {
    readonly snapshot: PublicStatsLatestResponse | undefined;
    readonly key: PublicStatMetricKey;
}): number | null {
    const metric = snapshot?.scopes.all?.[key] as
        | { readonly value?: number; readonly rows?: readonly { readonly value: number }[] }
        | { readonly points?: readonly unknown[] }
        | undefined;
    if (!metric) return null;
    if ('value' in metric && typeof metric.value === 'number') return metric.value;
    if ('rows' in metric && Array.isArray(metric.rows)) {
        return metric.rows.reduce((sum, row) => sum + row.value, 0);
    }
    if ('points' in metric && Array.isArray(metric.points)) return metric.points.length;
    return null;
}

/** Days after which the latest snapshot is flagged as stale. */
export const PUBLIC_STATS_STALE_AFTER_DAYS = 2;

/**
 * Whether the snapshot is older than {@link PUBLIC_STATS_STALE_AFTER_DAYS} (the
 * cron should have written one every day).
 *
 * @param input.snapshotDate - `YYYY-MM-DD` of the latest snapshot, or null
 * @param input.now - Current instant
 */
export function isSnapshotStale({
    snapshotDate,
    now
}: {
    readonly snapshotDate: string | null;
    readonly now: Date;
}): boolean {
    if (snapshotDate === null) return false;
    const [y, m, d] = snapshotDate.split('-').map(Number) as [number, number, number];
    const ageDays = (now.getTime() - Date.UTC(y, m - 1, d)) / 86_400_000;
    return ageDays > PUBLIC_STATS_STALE_AFTER_DAYS;
}
