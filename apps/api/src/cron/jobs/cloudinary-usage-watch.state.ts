/**
 * Pure logic and persisted state of the `cloudinary-usage-watch` cron (HOS-2952).
 *
 * The watcher keeps NO table of its own. Every run writes its reading and alert state
 * into `cron_runs.details`, and the next run (and the admin page) read it back from the
 * most recent non-dry run that carries a parseable reading. The alert state is carried
 * forward run after run, which is what de-duplicates the notices:
 *
 * - crossing into alert (previous state was not `alert`, or there is no previous run)
 *   → Sentry capture + email;
 * - escalating to `critical` (100 % or more) from a lower severity in the same alert
 *   episode → Sentry capture + email at once, regardless of the repeat window;
 * - staying in alert at the same severity → email again only once
 *   {@link ALERT_EMAIL_REPEAT_MS} has passed since the last SETTLED email, never every
 *   hour;
 * - back under the threshold → the episode state resets, so the next crossing alerts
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

/** Severity of an alert: `critical` at 100 % of the credit limit or more. */
export const CloudinaryUsageAlertSeveritySchema = z.enum(['warning', 'critical']);

/** Severity of an alert: `critical` at 100 % of the credit limit or more. */
export type CloudinaryUsageAlertSeverity = z.infer<typeof CloudinaryUsageAlertSeveritySchema>;

/** The part of `cron_runs.details` the watcher reads back. */
export const CloudinaryUsageWatchDetailsSchema = z.object({
    reading: CloudinaryUsageReadingSchema,
    thresholdPercent: z.number(),
    alertState: CloudinaryUsageAlertStateSchema,
    lastAlertEmailAt: z.string().nullable(),
    /** Severity of the last settled alert email of the current episode. */
    lastAlertEmailSeverity: CloudinaryUsageAlertSeveritySchema.nullable().default(null),
    /** Highest severity Sentry was told about in the current episode. */
    notifiedSeverity: CloudinaryUsageAlertSeveritySchema.nullable().default(null)
});

/** The part of `cron_runs.details` the watcher reads back. */
export type CloudinaryUsageWatchDetails = z.infer<typeof CloudinaryUsageWatchDetailsSchema>;

/** The episode fields a run carries forward. */
export type CloudinaryUsageEpisodeState = Pick<
    CloudinaryUsageWatchDetails,
    'alertState' | 'lastAlertEmailAt' | 'lastAlertEmailSeverity' | 'notifiedSeverity'
>;

/** `details.reason` of a run skipped because another run held the cron lock. */
export const LOCK_NOT_ACQUIRED_REASON = 'lock_not_acquired' as const;

/**
 * Whether a recorded run was skipped on the cron lock. Such a run checked nothing, so
 * the admin page passes over it when it reports the outcome of the latest run.
 *
 * @param input.details - `cron_runs.details` of the run.
 * @returns `true` for a lock skip.
 */
export function isLockSkippedRun({ details }: { readonly details?: unknown }): boolean {
    if (typeof details !== 'object' || details === null) return false;
    const record = details as Record<string, unknown>;
    return record.skipped === true && record.reason === LOCK_NOT_ACQUIRED_REASON;
}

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

/** Rank of a severity, so `critical` compares above `warning` and both above none. */
function severityRank(severity: CloudinaryUsageAlertSeverity | null | undefined): number {
    if (severity === 'critical') return 2;
    if (severity === 'warning') return 1;
    return 0;
}

/**
 * Decides the severity of a reading that is in alert.
 *
 * @param input.usedPercent - Credit usage, 0-100+.
 * @returns `critical` at 100 % or more, `warning` otherwise.
 */
export function alertSeverityOf({
    usedPercent
}: {
    readonly usedPercent: number;
}): CloudinaryUsageAlertSeverity {
    return usedPercent >= 100 ? 'critical' : 'warning';
}

/**
 * Decides which alert channels fire for this run.
 *
 * @param input.alertState - State decided for the current reading.
 * @param input.severity - Severity of the current reading.
 * @param input.previous - Last good persisted state, or `null` when there is none.
 * @param input.now - Current time.
 * @returns `captureSentry` on a crossing or an escalation to a severity Sentry has not
 *   seen in this episode; `emailDue` on those, on a severity above the last settled
 *   email, or once the repeat window has passed since it.
 */
export function decideAlertActions({
    alertState,
    severity,
    previous,
    now
}: {
    readonly alertState: CloudinaryUsageAlertState;
    readonly severity: CloudinaryUsageAlertSeverity;
    readonly previous: CloudinaryUsageEpisodeState | null;
    readonly now: Date;
}): { readonly captureSentry: boolean; readonly emailDue: boolean } {
    if (alertState !== 'alert') {
        return { captureSentry: false, emailDue: false };
    }
    const crossing = previous?.alertState !== 'alert';
    if (crossing) {
        return { captureSentry: true, emailDue: true };
    }
    const captureSentry = severityRank(severity) > severityRank(previous?.notifiedSeverity);
    if (severityRank(severity) > severityRank(previous?.lastAlertEmailSeverity)) {
        return { captureSentry, emailDue: true };
    }
    const lastSent = previous?.lastAlertEmailAt
        ? Date.parse(previous.lastAlertEmailAt)
        : Number.NaN;
    const emailDue = Number.isNaN(lastSent) || now.getTime() - lastSent >= ALERT_EMAIL_REPEAT_MS;
    return { captureSentry, emailDue };
}

/**
 * Computes the episode fields this run persists.
 *
 * @param input.alertState - State decided for the current reading.
 * @param input.severity - Severity of the current reading.
 * @param input.previous - Last good persisted state, or `null` when there is none.
 * @param input.sentryCaptured - Whether this run captured the alert in Sentry.
 * @param input.emailSettled - Whether this run's alert email went out or is queued for
 *   retry by the notification layer (so the watcher must not send it again).
 * @param input.now - Current time.
 * @returns Everything reset under the threshold; otherwise the email fields move to
 *   `now`/`severity` after a settled email and the Sentry severity keeps the episode max.
 */
export function nextEpisodeState({
    alertState,
    severity,
    previous,
    sentryCaptured,
    emailSettled,
    now
}: {
    readonly alertState: CloudinaryUsageAlertState;
    readonly severity: CloudinaryUsageAlertSeverity;
    readonly previous: CloudinaryUsageEpisodeState | null;
    readonly sentryCaptured: boolean;
    readonly emailSettled: boolean;
    readonly now: Date;
}): Omit<CloudinaryUsageEpisodeState, 'alertState'> {
    if (alertState !== 'alert') {
        return { lastAlertEmailAt: null, lastAlertEmailSeverity: null, notifiedSeverity: null };
    }
    const carried = previous?.alertState === 'alert' ? previous : null;
    return {
        lastAlertEmailAt: emailSettled ? now.toISOString() : (carried?.lastAlertEmailAt ?? null),
        lastAlertEmailSeverity: emailSettled ? severity : (carried?.lastAlertEmailSeverity ?? null),
        notifiedSeverity: sentryCaptured ? severity : (carried?.notifiedSeverity ?? null)
    };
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
