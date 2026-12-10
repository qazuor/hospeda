/**
 * Cloudinary usage feature types (HOS-2952).
 *
 * Mirror of the `GET /api/v1/admin/system/cloudinary-usage` payload, which is defined
 * inline in the API route (endpoint-private, like the system-health widget).
 *
 * @module features/cloudinary-usage/types
 */

/** One credit reading taken by the `cloudinary-usage-watch` cron. */
export interface CloudinaryUsageReading {
    readonly creditsUsed: number;
    readonly creditsLimit: number;
    readonly usedPercent: number;
    readonly plan: string | null;
    readonly providerUpdatedAt: string | null;
    readonly cloudName: string | null;
}

/** Outcome of the latest non-dry run of the watcher. */
export interface CloudinaryUsageLastRun {
    readonly status: 'success' | 'partial' | 'failed' | 'timeout';
    readonly startedAt: string;
    readonly errorMessage: string | null;
}

/** Payload of the admin Cloudinary usage endpoint. */
export interface CloudinaryUsageStatus {
    /** Threshold configured now. */
    readonly thresholdPercent: number;
    /** Threshold the latest reading was judged against. */
    readonly evaluatedThresholdPercent: number | null;
    readonly alertState: 'ok' | 'alert' | 'unknown';
    readonly reading: CloudinaryUsageReading | null;
    readonly checkedAt: string | null;
    readonly lastAlertEmailAt: string | null;
    readonly lastRun: CloudinaryUsageLastRun | null;
}
