import { z } from 'zod';
import { PublicStatMetricKeySchema, PublicStatsRangeSchema } from './public-stats-keys.schema.js';

/** Largest minimum the admin may set for a metric. */
export const PUBLIC_STATS_MAX_MINIMUM = 1_000_000_000;

/** Visibility and minimum of one metric. */
export const PublicStatsMetricConfigSchema = z.object({
    /** Whether the metric is published at all. */
    visible: z.boolean(),
    /** Below this value the metric (or row) is hidden when `hideBelowMinimum`. 0 = no minimum. */
    minimum: z.number().int().nonnegative().max(PUBLIC_STATS_MAX_MINIMUM)
});

/**
 * Value shape for `analytics.publicStats` (HOS-3217 §6.4). A metric with no
 * entry is NOT visible (fail closed); an absent or invalid row hides everything.
 * Only the public mode reads it.
 */
export const PublicStatsConfigValueSchema = z.object({
    /** Per-metric visibility and minimum. */
    metrics: z.partialRecord(PublicStatMetricKeySchema, PublicStatsMetricConfigSchema),
    /** Hide metrics and rows whose value is below their minimum. */
    hideBelowMinimum: z.boolean(),
    /** Round every published value to two significant figures, downwards. */
    roundValues: z.boolean()
});

/** Value of `analytics.publicStats`. */
export type PublicStatsConfigValue = z.infer<typeof PublicStatsConfigValueSchema>;

/** Config applied when the row is absent or invalid: nothing is visible. */
export const DEFAULT_PUBLIC_STATS_CONFIG: PublicStatsConfigValue = {
    metrics: {},
    hideBelowMinimum: true,
    roundValues: true
};

/** Body of `POST /api/v1/admin/public-stats/preview`. */
export const PublicStatsPreviewRequestSchema = z
    .object({
        /** Config to preview, not saved. */
        config: PublicStatsConfigValueSchema,
        /** Range to preview. */
        range: PublicStatsRangeSchema
    })
    .strict();

/** Preview request body. */
export type PublicStatsPreviewRequest = z.infer<typeof PublicStatsPreviewRequestSchema>;
