/**
 * @file public-stats-ports.ts
 * @description Ports of the public sales stats snapshot (HOS-3217): what the
 * service needs from Umami (read-only) and from the database. The composition
 * logic depends on these interfaces only, so it is tested with fakes and the
 * adapters (`apps/api/src/lib/umami-site-stats-client.ts` and
 * `PublicStatsDbReader`) stay swappable.
 */

import type { PublicStatsRangeWindow } from '@repo/schemas';

/** A market-time window of whole days, `YYYY-MM-DD` inclusive on both ends. */
export interface PublicStatsDayWindow {
    /** First day. */
    readonly from: string;
    /** Last day. */
    readonly to: string;
}

/** Bucket size of a series. */
export type PublicStatsSeriesUnit = 'hour' | 'day' | 'month';

/** A bucket of a series; `t` is already normalized (`YYYY-MM-DDTHH`, `YYYY-MM-DD` or `YYYY-MM`). */
export interface PublicStatsUmamiPoint {
    /** Bucket label. */
    readonly t: string;
    /** Count. */
    readonly value: number;
}

/** A row of a breakdown. */
export interface PublicStatsUmamiRow {
    /** Raw key as Umami reports it. */
    readonly key: string;
    /** Count. */
    readonly value: number;
}

/** Dimensions read from Umami for the public stats. */
export type PublicStatsUmamiDimension =
    | 'country'
    | 'region'
    | 'device'
    | 'referrer'
    /** Detailed mode only (HOS-3217 F2). */
    | 'path'
    | 'browser'
    | 'os'
    | 'city';

/**
 * Read-only Umami access. `pathSegment` narrows to one vertical's public pages
 * (for example `alojamientos`); absent means the whole site. Every method throws
 * on failure; an HTTP 4xx or a schema mismatch is how a rejected `path` filter
 * shows up and the composer degrades that scope instead of failing the run.
 */
export interface PublicStatsUmamiPort {
    /** Totals of a window. `visits` is null when Umami does not report it. */
    getStats(input: {
        readonly window: PublicStatsDayWindow;
        readonly pathSegment?: string;
    }): Promise<{
        readonly visitors: number;
        readonly pageviews: number;
        readonly visits: number | null;
        /** Single-page visits; omitted or null when Umami does not report it. */
        readonly bounces?: number | null;
    }>;
    /** Visitors and pageviews per bucket. */
    getSeries(input: {
        readonly window: PublicStatsDayWindow;
        readonly unit: PublicStatsSeriesUnit;
        readonly pathSegment?: string;
    }): Promise<{
        readonly visitors: readonly PublicStatsUmamiPoint[];
        readonly pageviews: readonly PublicStatsUmamiPoint[];
    }>;
    /** Ranked rows of a dimension, highest first. */
    getBreakdown(input: {
        readonly window: PublicStatsDayWindow;
        readonly dimension: PublicStatsUmamiDimension;
        /** Rows to read; defaults to the client's own cap. */
        readonly limit?: number;
        readonly pathSegment?: string;
    }): Promise<readonly PublicStatsUmamiRow[]>;
    /**
     * Pageviews of one vertical computed from the per-path breakdown (sum of the
     * paths that start with `/<lang>/<segment>/`). The fallback when the `path`
     * filter of `getStats` is unreliable.
     */
    getPathPageviews(input: {
        readonly window: PublicStatsDayWindow;
        readonly pathSegment: string;
    }): Promise<number>;
}

/** DB-backed metrics of one scope and window (HOS-3217 §6.6). */
export interface PublicStatsDbMetrics {
    /** Current stock of listings visible on the web (same in every range). */
    readonly publishedListings: number;
    /** Conversations sent to owners in the window, with the per-bucket series. */
    readonly inquiries: {
        readonly value: number;
        readonly points: readonly PublicStatsUmamiPoint[];
    };
    /** Phone and WhatsApp clicks by kind. */
    readonly contactClicks: {
        readonly rows: readonly { readonly key: string; readonly value: number }[];
        readonly granularity?: 'day' | 'month';
    };
    /** Approved reviews created in the window. */
    readonly publishedReviews: number;
    /** Most viewed published destinations. */
    readonly topDestinations: {
        readonly rows: readonly { readonly key: string; readonly value: number }[];
        readonly granularity?: 'day' | 'month';
    };
    /** Most viewed listing categories (listing types). */
    readonly topCategories: {
        readonly rows: readonly { readonly key: string; readonly value: number }[];
        readonly granularity?: 'day' | 'month';
    };
}

/** Database reads of the snapshot, by scope and window. */
export interface PublicStatsDbPort {
    /**
     * All DB metrics of a scope for a range.
     *
     * @param input.scope - `all` or a listing vertical
     * @param input.range - The resolved range window
     * @param input.unit - Bucket of the inquiries series
     */
    readMetrics(input: {
        readonly scope: 'all' | 'accommodation' | 'venue' | 'experience';
        readonly range: PublicStatsRangeWindow;
        readonly unit: PublicStatsSeriesUnit;
    }): Promise<PublicStatsDbMetrics>;
}
