/**
 * Admin Cloudinary usage endpoint (HOS-2952).
 *
 * Serves the admin page Operations → Cloudinary: the latest credit reading taken by the
 * `cloudinary-usage-watch` cron, its alert state, and the outcome of the latest run.
 * It reads `cron_runs` (where the cron persists its state) and never calls Cloudinary
 * itself: the Admin API is rate-limited, and the page must show what the alert saw.
 *
 * Permission: SYSTEM_MAINTENANCE_MODE, the same gate as the rest of the platform
 * operations surface (cron admin, system health).
 *
 * @module routes/system/admin/cloudinary-usage
 */
import { CronRunStatusEnum, PermissionEnum } from '@repo/schemas';
import { CronRunService, ServiceError } from '@repo/service-core';
import { z } from 'zod';
import {
    CLOUDINARY_USAGE_WATCH_JOB_NAME,
    CloudinaryUsageReadingSchema,
    findLatestWatchState,
    isLockSkippedRun,
    RECENT_RUNS_SCANNED
} from '../../../cron/jobs/cloudinary-usage-watch.state.js';
import { getActorFromContext } from '../../../utils/actor.js';
import { env } from '../../../utils/env.js';
import { apiLogger } from '../../../utils/logger.js';
import { createAdminRoute } from '../../../utils/route-factory.js';

/**
 * Response payload of the Cloudinary usage endpoint.
 *
 * - `thresholdPercent`: threshold configured NOW (env). `evaluatedThresholdPercent` is
 *   the one the latest reading was judged against; they differ until the next run
 *   after a change.
 * - `alertState`: `unknown` until the cron has taken a first good reading.
 * - `lastRun`: latest non-dry run that actually checked (lock skips are passed over),
 *   which may be a failure newer than the reading.
 */
export const CloudinaryUsageStatusSchema = z.object({
    thresholdPercent: z.number(),
    evaluatedThresholdPercent: z.number().nullable(),
    alertState: z.enum(['ok', 'alert', 'unknown']),
    reading: CloudinaryUsageReadingSchema.nullable(),
    checkedAt: z.string().nullable(),
    lastAlertEmailAt: z.string().nullable(),
    lastRun: z
        .object({
            status: CronRunStatusEnum,
            startedAt: z.string(),
            errorMessage: z.string().nullable()
        })
        .nullable()
});

/** Response payload of the Cloudinary usage endpoint. */
export type CloudinaryUsageStatus = z.infer<typeof CloudinaryUsageStatusSchema>;

/** Lazy singleton: reading is stateless. */
let cronRunServiceInstance: CronRunService | null = null;
function cronRunService(): CronRunService {
    cronRunServiceInstance ??= new CronRunService({ logger: apiLogger });
    return cronRunServiceInstance;
}

/**
 * GET /api/v1/admin/system/cloudinary-usage
 *
 * Latest Cloudinary credit reading and alert state, as recorded by the watcher cron.
 */
export const adminCloudinaryUsageRoute = createAdminRoute({
    method: 'get',
    path: '/cloudinary-usage',
    summary: 'Get Cloudinary usage (admin)',
    description:
        'Returns the latest Cloudinary credit reading recorded by the cloudinary-usage-watch ' +
        'cron, its alert state and the outcome of the latest run. Requires ' +
        'SYSTEM_MAINTENANCE_MODE permission.',
    tags: ['System'],
    requiredPermissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE],
    responseSchema: CloudinaryUsageStatusSchema,
    handler: async (c): Promise<CloudinaryUsageStatus> => {
        const actor = getActorFromContext(c);
        const result = await cronRunService().listRuns({
            actor,
            filter: {
                jobName: CLOUDINARY_USAGE_WATCH_JOB_NAME,
                page: 1,
                pageSize: RECENT_RUNS_SCANNED
            }
        });
        if (result.error) {
            apiLogger.error(result.error, 'adminCloudinaryUsage failed');
            throw new ServiceError(result.error.code, result.error.message);
        }

        const runs = result.data?.items ?? [];
        const latest = findLatestWatchState({ runs });
        // A lock skip checked nothing: report the latest run that actually checked.
        const lastRun =
            runs.find((run) => !run.dryRun && !isLockSkippedRun({ details: run.details })) ?? null;

        return {
            thresholdPercent: env.HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT,
            evaluatedThresholdPercent: latest?.details.thresholdPercent ?? null,
            alertState: latest?.details.alertState ?? 'unknown',
            reading: latest?.details.reading ?? null,
            checkedAt: latest?.checkedAt ?? null,
            lastAlertEmailAt: latest?.details.lastAlertEmailAt ?? null,
            lastRun: lastRun
                ? {
                      status: lastRun.status,
                      startedAt: new Date(lastRun.startedAt).toISOString(),
                      errorMessage: lastRun.errorMessage ?? null
                  }
                : null
        };
    },
    options: {
        customRateLimit: { requests: 60, windowMs: 60_000 }
    }
});
