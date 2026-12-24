import { z } from 'zod';
import {
    DEFAULT_PUBLIC_STATS_RANGE,
    PUBLIC_STATS_MAX_ROWS,
    PublicStatMetricKeySchema,
    PublicStatsRangeSchema,
    PublicStatsScopeSchema
} from './public-stats-keys.schema.js';
import {
    PublicStatsDateSchema,
    PublicStatsGranularitySchema,
    PublicStatsRangeWindowSchema,
    PublicStatsTrackingModeEntrySchema
} from './public-stats-snapshot.schema.js';

const countSchema = z.number().int().nonnegative();

/** A point of a published series. `approximate` is present (true) only when rounding changed it. */
export const PublicStatsPublicPointSchema = z
    .object({ t: z.string(), value: countSchema, approximate: z.literal(true).optional() })
    .strict();

/** A row of a published ranked list. */
export const PublicStatsPublicRowSchema = z
    .object({
        key: z.string(),
        value: countSchema,
        approximate: z.literal(true).optional(),
        /** Share of the exact total, integer percent, computed before rounding. */
        sharePct: z.number().int().min(0).max(100)
    })
    .strict();

/**
 * One published metric. Never carries `minimum`, `visible` or the config, and
 * never an exact value when rounding is on (HOS-3217 §6.7). `.strict()` so a
 * new internal field cannot leak by accident.
 */
export const PublicStatsPublicMetricSchema = z
    .object({
        value: countSchema.optional(),
        approximate: z.literal(true).optional(),
        points: z.array(PublicStatsPublicPointSchema).max(400).optional(),
        rows: z.array(PublicStatsPublicRowSchema).max(PUBLIC_STATS_MAX_ROWS).optional(),
        granularity: PublicStatsGranularitySchema.optional()
    })
    .strict();

/** One published metric. */
export type PublicStatsPublicMetric = z.infer<typeof PublicStatsPublicMetricSchema>;

/** Published metrics of one scope; a hidden metric has no key. */
export const PublicStatsPublicScopeSchema = z.partialRecord(
    PublicStatMetricKeySchema,
    PublicStatsPublicMetricSchema
);

/** Published metrics of one scope. */
export type PublicStatsPublicScope = z.infer<typeof PublicStatsPublicScopeSchema>;

/**
 * Body of `GET /api/v1/public/stats-snapshot` (HOS-3217 §6.7). With no snapshot:
 * `{ snapshotDate: null, scopes: {} }`.
 */
export const PublicStatsPublicResponseSchema = z
    .object({
        snapshotDate: PublicStatsDateSchema.nullable(),
        generatedAt: z.string().datetime({ offset: true }).optional(),
        range: PublicStatsRangeWindowSchema.optional(),
        trackingModeHistory: z.array(PublicStatsTrackingModeEntrySchema).optional(),
        scopes: z.partialRecord(PublicStatsScopeSchema, PublicStatsPublicScopeSchema)
    })
    .strict();

/** Body of the public stats snapshot endpoint. */
export type PublicStatsPublicResponse = z.infer<typeof PublicStatsPublicResponseSchema>;

/** Query of `GET /api/v1/public/stats-snapshot` and `GET /api/v1/admin/public-stats/latest`. */
export const PublicStatsRangeQuerySchema = z.object({
    range: PublicStatsRangeSchema.default(DEFAULT_PUBLIC_STATS_RANGE)
});

/** Parsed range query. */
export type PublicStatsRangeQuery = z.infer<typeof PublicStatsRangeQuerySchema>;
