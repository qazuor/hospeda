import { z } from 'zod';

/**
 * Closed vocabularies of the public sales stats page (HOS-3217 §6.7).
 *
 * `PUBLIC_STAT_METRIC_KEYS` is the axis of the admin visibility config, of the
 * raw snapshot and of the public response: a metric exists in all three or in
 * none. Append-only: a stored `analytics.publicStats` row keys on these names.
 */
export const PUBLIC_STAT_METRIC_KEYS = [
    'visitors',
    'pageviews',
    'countries',
    'regions',
    'devices',
    'channels',
    'seasonality',
    'publishedListings',
    'inquiries',
    'contactClicks',
    'publishedReviews',
    'topDestinations',
    'topCategories'
] as const;

/** Zod enum of the public stat metric keys. */
export const PublicStatMetricKeySchema = z.enum(PUBLIC_STAT_METRIC_KEYS);

/** A public stat metric key. */
export type PublicStatMetricKey = z.infer<typeof PublicStatMetricKeySchema>;

/**
 * The preset ranges precomputed by the daily job (HOS-3217 §6.3), relative to
 * the snapshot date (the last full market day).
 */
export const PUBLIC_STATS_RANGES = [
    'yesterday',
    'last7d',
    'last30d',
    'thisMonth',
    'lastMonth',
    'last12m',
    'thisYear'
] as const;

/** Zod enum of the preset ranges. */
export const PublicStatsRangeSchema = z.enum(PUBLIC_STATS_RANGES);

/** A preset range key. */
export type PublicStatsRange = z.infer<typeof PublicStatsRangeSchema>;

/** Range served when the request carries none. */
export const DEFAULT_PUBLIC_STATS_RANGE: PublicStatsRange = 'last30d';

/**
 * The scopes a snapshot is computed for: the whole platform and each vertical
 * with listings and its own public traffic. `tourist` and `partner` have none.
 */
export const PUBLIC_STATS_SCOPES = ['all', 'accommodation', 'venue', 'experience'] as const;

/** Zod enum of the snapshot scopes. */
export const PublicStatsScopeSchema = z.enum(PUBLIC_STATS_SCOPES);

/** A snapshot scope. */
export type PublicStatsScope = z.infer<typeof PublicStatsScopeSchema>;

/** Metrics that carry a time series next to their headline number. */
export const PUBLIC_STAT_SERIES_METRIC_KEYS = ['visitors', 'pageviews', 'inquiries'] as const;

/** Metrics that are a ranked list of rows. */
export const PUBLIC_STAT_ROWS_METRIC_KEYS = [
    'countries',
    'regions',
    'devices',
    'channels',
    'topDestinations',
    'topCategories'
] as const;

/** Days a snapshot row is kept before the job purges it (HOS-3217 §6.4). */
export const PUBLIC_STATS_SNAPSHOT_RETENTION_DAYS = 35;

/** Maximum rows of a ranked list (HOS-3217 §6.7). */
export const PUBLIC_STATS_MAX_ROWS = 10;
