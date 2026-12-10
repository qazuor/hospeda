/**
 * Pure logic and persisted state of the `cloudinary-usage-watch` cron (HOS-2952).
 *
 * The watcher keeps NO table of its own. Every run writes its reading and alert state
 * into `cron_runs.details`, and the next run (and the admin page) read it back from the
 * most recent non-dry run that carries a parseable reading. `lastAlertEmailAt` is
 * carried forward run after run, which is what de-duplicates the email:
 *
 * - crossing into alert (previous state was not `alert`, or there is no previous run)
 *   → Sentry capture + email;
 * - staying in alert → email again only once {@link ALERT_EMAIL_REPEAT_MS} has passed
 *   since the last DELIVERED email, never every hour;
 * - back under the threshold → `lastAlertEmailAt` resets, so the next crossing alerts
 *   again at once.
 *
 * A failed run (Cloudinary unreachable) writes no reading, so it never breaks the chain:
 * the next run reads the last good state.
 *
 * @module cron/jobs/cloudinary-usage-watch.state
 */

import { z } from 'zod';

/** Registered name of the watcher cron. */
export const CLOUDINARY_USAGE_WATCH_JOB_NAME = 'cloudinary-usage-watch' as const;

/** Minimum gap between two alert emails while usage stays above the threshold. */
export const ALERT_EMAIL_REPEAT_MS = 24 * 60 * 60 * 1000;

/**
 * How many recent runs are scanned for the last good state. Hourly runs make this a
 * day of consecutive failures before the chain is lost; losing it only means one
 * extra alert email once Cloudinary answers again.
 */
export const RECENT_RUNS_SCANNED = 25;

/** Alert state decided by a run. */
export const CloudinaryUsageAlertStateSchema = z.enum(['ok', 'alert']);

/** Alert state decided by a run. */
export type CloudinaryUsageAlertState = z.infer<typeof CloudinaryUsageAlertStateSchema>;

/** One usage reading as persisted in `cron_runs.details.reading`. */
export const CloudinaryUsageReadingSchema = z.object({
    creditsUsed: z.number(),
    creditsLimit: z.number(),
    usedPercent: z.number(),
    plan: z.string().nullable(),
    providerUpdatedAt: z.string().nullable(),
    cloudName: z.string().nullable()
});

/** One usage reading as persisted in `cron_runs.details.reading`. */
export type CloudinaryUsageReading = z.infer<typeof CloudinaryUsageReadingSchema>;

/** The part of `cron_runs.details` the watcher reads back. */
export const CloudinaryUsageWatchDetailsSchema = z.object({
    reading: CloudinaryUsageReadingSchema,
    thresholdPercent: z.number(),
    alertState: CloudinaryUsageAlertStateSchema,
    lastAlertEmailAt: z.string().nullable()
});

/** The part of `cron_runs.details` the watcher reads back. */
export type CloudinaryUsageWatchDetails = z.infer<typeof CloudinaryUsageWatchDetailsSchema>;

/** Minimal shape of a recorded run the state reader needs. */
export interface RecordedWatchRun {
    readonly dryRun: boolean;
    readonly startedAt: Date | string;
    readonly details?: unknown;
}

/** The latest good state plus when it was measured. */
export interface LatestWatchState {
    readonly details: CloudinaryUsageWatchDetails;
    /** `startedAt` of the run that took the reading (ISO string). */
    readonly checkedAt: string;
}

/**
 * Decides the alert state of a reading.
 *
 * @param input.usedPercent - Credit usage, 0-100+.
 * @param input.thresholdPercent - Configured threshold, 1-100.
 * @returns `alert` when usage is at or above the threshold, `ok` otherwise.
 */
export function evaluateAlertState({
    usedPercent,
    thresholdPercent
}: {
    readonly usedPercent: number;
    readonly thresholdPercent: number;
}): CloudinaryUsageAlertState {
    return usedPercent >= thresholdPercent ? 'alert' : 'ok';
}

/**
 * Decides which alert channels fire for this run.
 *
 * @param input.alertState - State decided for the current reading.
 * @param input.previous - Last good persisted state, or `null` when there is none.
 * @param input.now - Current time.
 * @returns `captureSentry` only on a crossing into alert; `emailDue` on a crossing or
 *   once the repeat window has passed since the last delivered email.
 */
export function decideAlertActions({
    alertState,
    previous,
    now
}: {
    readonly alertState: CloudinaryUsageAlertState;
    readonly previous: Pick<CloudinaryUsageWatchDetails, 'alertState' | 'lastAlertEmailAt'> | null;
    readonly now: Date;
}): { readonly captureSentry: boolean; readonly emailDue: boolean } {
    if (alertState !== 'alert') {
        return { captureSentry: false, emailDue: false };
    }
    const crossing = previous?.alertState !== 'alert';
    if (crossing) {
        return { captureSentry: true, emailDue: true };
    }
    const lastSent = previous?.lastAlertEmailAt
        ? Date.parse(previous.lastAlertEmailAt)
        : Number.NaN;
    const emailDue = Number.isNaN(lastSent) || now.getTime() - lastSent >= ALERT_EMAIL_REPEAT_MS;
    return { captureSentry: false, emailDue };
}

/**
 * Computes the `lastAlertEmailAt` this run persists.
 *
 * @param input.alertState - State decided for the current reading.
 * @param input.previousLastAlertEmailAt - Value carried by the last good state.
 * @param input.emailDelivered - Whether this run delivered the alert email to anyone.
 * @param input.now - Current time.
 * @returns `null` under the threshold, `now` after a delivery, the carried value otherwise.
 */
export function nextLastAlertEmailAt({
    alertState,
    previousLastAlertEmailAt,
    emailDelivered,
    now
}: {
    readonly alertState: CloudinaryUsageAlertState;
    readonly previousLastAlertEmailAt: string | null;
    readonly emailDelivered: boolean;
    readonly now: Date;
}): string | null {
    if (alertState !== 'alert') return null;
    if (emailDelivered) return now.toISOString();
    return previousLastAlertEmailAt;
}

/**
 * Finds the latest good state among recorded runs, newest first.
 *
 * Dry runs and runs without a parseable reading (failures, skips) are passed over.
 *
 * @param input.runs - Recorded runs of the watcher, newest first.
 * @returns The latest good state, or `null` when no run carries one.
 */
export function findLatestWatchState({
    runs
}: {
    readonly runs: readonly RecordedWatchRun[];
}): LatestWatchState | null {
    for (const run of runs) {
        if (run.dryRun) continue;
        const parsed = CloudinaryUsageWatchDetailsSchema.safeParse(run.details);
        if (parsed.success) {
            const startedAt =
                run.startedAt instanceof Date ? run.startedAt : new Date(run.startedAt);
            return { details: parsed.data, checkedAt: startedAt.toISOString() };
        }
    }
    return null;
}
