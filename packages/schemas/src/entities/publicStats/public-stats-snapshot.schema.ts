import { z } from 'zod';
import { TrackingModeSchema } from '../platformSettings/platform-settings.schema.js';
import {
    PUBLIC_STATS_MAX_ROWS,
    PublicStatsRangeSchema,
    PublicStatsScopeSchema
} from './public-stats-keys.schema.js';

const countSchema = z.number().int().nonnegative();

/** One point of a series. `t` is `YYYY-MM-DD`, `YYYY-MM` or `YYYY-MM-DDTHH` by granularity. */
export const PublicStatsPointSchema = z.object({
    /** Bucket label in market time. */
    t: z.string().min(1).max(32),
    /** Count in the bucket. */
    value: countSchema
});

/** One row of a ranked list, highest value first. */
export const PublicStatsRowSchema = z.object({
    /** Row identity (country code, device, channel, slug, listing type...). */
    key: z.string().min(1).max(128),
    /** Count for the row. */
    value: countSchema
});

/** Granularity of a DB-backed metric whose window crossed the live retention (R-5). */
export const PublicStatsGranularitySchema = z.enum(['day', 'month']);

const seriesFields = {
    value: countSchema,
    points: z.array(PublicStatsPointSchema).max(400)
};
const rowsFields = { rows: z.array(PublicStatsRowSchema).max(PUBLIC_STATS_MAX_ROWS) };

/**
 * RAW metrics of one snapshot row, exactly as the job computed them. Never
 * served as is: the policy filters and rounds them first (HOS-3217 §6.5).
 * Every key is optional: `visitors` is absent for a vertical whose unique
 * visitor filter is unreliable (§6.2), and the job omits what it could not read.
 */
export const PublicStatsSnapshotMetricsSchema = z
    .object({
        visitors: z.object(seriesFields),
        pageviews: z.object(seriesFields),
        countries: z.object(rowsFields),
        regions: z.object(rowsFields),
        devices: z.object(rowsFields),
        channels: z.object(rowsFields),
        /** Monthly closed-month series; only served with at least 12 months with data. */
        seasonality: z.object({ points: z.array(PublicStatsPointSchema).max(400) }),
        publishedListings: z.object({ value: countSchema }),
        inquiries: z.object(seriesFields),
        contactClicks: z.object({
            value: countSchema,
            ...rowsFields,
            granularity: PublicStatsGranularitySchema.optional()
        }),
        publishedReviews: z.object({ value: countSchema }),
        topDestinations: z.object({
            ...rowsFields,
            granularity: PublicStatsGranularitySchema.optional()
        }),
        topCategories: z.object({
            ...rowsFields,
            granularity: PublicStatsGranularitySchema.optional()
        })
    })
    .partial();

/** Raw metrics of one snapshot row. */
export type PublicStatsSnapshotMetrics = z.infer<typeof PublicStatsSnapshotMetricsSchema>;

/** One entry of the tracking mode history carried by every snapshot row. */
export const PublicStatsTrackingModeEntrySchema = z.object({
    /** Mode in force from `since`. */
    mode: TrackingModeSchema,
    /** When that mode started, ISO-8601. `null` when it was never written. */
    since: z.string().datetime({ offset: true }).nullable()
});

/** One tracking mode history entry. */
export type PublicStatsTrackingModeEntry = z.infer<typeof PublicStatsTrackingModeEntrySchema>;

/** Date in market time, `YYYY-MM-DD`. */
export const PublicStatsDateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
    .refine(
        (value) => {
            // Round trip: `Date.parse('2026-02-30')` rolls over to March, so compare the parts.
            const [y, m, d] = value.split('-').map(Number) as [number, number, number];
            const date = new Date(Date.UTC(y, m - 1, d));
            return (
                date.getUTCFullYear() === y &&
                date.getUTCMonth() === m - 1 &&
                date.getUTCDate() === d
            );
        },
        { message: 'Not a real calendar date' }
    );

/** The window a range resolves to. */
export const PublicStatsRangeWindowSchema = z.object({
    /** Range key. */
    key: PublicStatsRangeSchema,
    /** First day, inclusive. */
    from: PublicStatsDateSchema,
    /** Last day, inclusive. */
    to: PublicStatsDateSchema
});

/** A resolved range window. */
export type PublicStatsRangeWindow = z.infer<typeof PublicStatsRangeWindowSchema>;

/**
 * One snapshot row as the job composes it, before it is stored: one per
 * (snapshot date, scope, range).
 */
export const PublicStatsSnapshotRowInputSchema = z.object({
    /** Last full market day. */
    snapshotDate: PublicStatsDateSchema,
    /** Scope of the row. */
    scope: PublicStatsScopeSchema,
    /** Window of the row. */
    range: PublicStatsRangeWindowSchema,
    /** Tracking mode in force at run time. */
    trackingMode: TrackingModeSchema,
    /** When that mode started. */
    trackingModeSince: z.string().datetime({ offset: true }).nullable(),
    /** Mode history carried over from the previous snapshot and extended. */
    trackingModeHistory: z.array(PublicStatsTrackingModeEntrySchema).max(100),
    /** Raw metrics. */
    metrics: PublicStatsSnapshotMetricsSchema
});

/** One snapshot row ready to store. */
export type PublicStatsSnapshotRowInput = z.infer<typeof PublicStatsSnapshotRowInputSchema>;

/**
 * Response of `GET /api/v1/admin/public-stats/latest`: the RAW (exact, unfiltered)
 * latest snapshot of a range, all scopes. `snapshotDate: null` when none exists.
 */
export const PublicStatsLatestResponseSchema = z.object({
    /** Snapshot date, or `null` when no snapshot exists. */
    snapshotDate: PublicStatsDateSchema.nullable(),
    /** When the rows were generated. */
    generatedAt: z.string().datetime({ offset: true }).nullable().optional(),
    /** The range window. */
    range: PublicStatsRangeWindowSchema.optional(),
    /** Mode history. */
    trackingModeHistory: z.array(PublicStatsTrackingModeEntrySchema).optional(),
    /** Raw metrics by scope. */
    scopes: z.partialRecord(PublicStatsScopeSchema, PublicStatsSnapshotMetricsSchema)
});

/** Latest raw snapshot of a range. */
export type PublicStatsLatestResponse = z.infer<typeof PublicStatsLatestResponseSchema>;
