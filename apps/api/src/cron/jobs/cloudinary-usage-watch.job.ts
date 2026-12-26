/**
 * Cloudinary Usage Watch Cron Job (HOS-2952)
 *
 * Hourly read of the Cloudinary account credit usage (Admin API `usage`, read-only).
 * At or above `HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT` (default 80) the alert
 * reaches three channels:
 *
 * 1. **Admin page** Operations → Cloudinary, which reads the reading and alert state
 *    this job persists in `cron_runs.details` (no table of its own).
 * 2. **Email** (`ADMIN_SYSTEM_EVENT`) to `HOSPEDA_ADMIN_NOTIFICATION_EMAILS`, once on
 *    crossing, at once again when usage escalates to 100 % (critical), and otherwise at
 *    most once per 24h while usage stays above.
 * 3. **Sentry**, captured on the crossing and on the escalation to critical.
 *
 * Overlap: a manual trigger racing a tick (or two containers during a Coolify rollout)
 * could both see "no alert yet" and alert twice. The handler therefore runs under
 * `withCronLock` (session advisory lock on a dedicated connection, key derived from the
 * job name, NO open transaction: the Cloudinary call and the email sends must never sit
 * inside a transaction, see HOS-112/HOS-129). A run that cannot take it returns at once.
 * `exclusive: true` is NOT used: the cron stagger guard reserves it for Mercado Pago
 * callers.
 *
 * Remaining narrow window (accepted, no claim mechanism): the runner records the run in
 * `cron_runs` AFTER the handler returns, i.e. after the lock is released. A second run
 * that takes the lock in that gap reads the previous state and may alert once more.
 *
 * Why 80: the Free plan only sends Cloudinary's own notices at 90 % and 100 %, and
 * custom thresholds are Enterprise-only.
 *
 * A Cloudinary failure never throws: the run records `failed` with the reason and is
 * captured in Sentry, and the next run picks up the last good state. Manually
 * dispatchable with `hops cron-trigger cloudinary-usage-watch`.
 *
 * @module cron/jobs/cloudinary-usage-watch
 */

import { buildAdminPanelUrl } from '@repo/config';
import { cronRunModel } from '@repo/db';
import type { ImageProvider } from '@repo/media/server';
import { supportsUsageReport } from '@repo/media/server';
import { NotificationType } from '@repo/notifications';
import { getMediaProvider } from '../../services/media.js';
import { env } from '../../utils/env.js';
import {
    type NotificationSendOutcome,
    trySendNotification
} from '../../utils/notification-helper.js';
import { resolveOpsRecipients } from '../../utils/ops-recipients.js';
import { withCronLock } from '../cron-lock.js';
import type { CronJobContext, CronJobDefinition, CronJobResult } from '../types.js';
import {
    alertSeverityOf,
    CLOUDINARY_USAGE_WATCH_JOB_NAME,
    type CloudinaryUsageReading,
    type CloudinaryUsageWatchDetails,
    decideAlertActions,
    evaluateAlertState,
    findLatestWatchState,
    LOCK_NOT_ACQUIRED_REASON,
    nextEpisodeState,
    RECENT_RUNS_SCANNED,
    type RecordedWatchRun
} from './cloudinary-usage-watch.state.js';

/** What the notification layer did with one alert email. */
export type AlertEmailDisposition = NonNullable<NotificationSendOutcome['disposition']>;

/**
 * Dispositions after which the watcher must NOT send the email again: delivered, queued
 * for retry by the notification layer itself (`send-failed`), or opted out (`skipped`).
 * Only `error` and `unavailable` are retried by the watcher next hour.
 */
const SETTLED_DISPOSITIONS: ReadonlySet<AlertEmailDisposition> = new Set([
    'sent',
    'send-failed',
    'skipped'
]);

/** Input of the alert email sender. */
export interface CloudinaryUsageAlertEmailInput {
    readonly recipientEmail: string;
    readonly reading: CloudinaryUsageReading;
    readonly thresholdPercent: number;
}

/**
 * Collaborators of the watcher, injectable so tests drive every branch without
 * module mocks.
 */
export interface CloudinaryUsageWatchDeps {
    /** Resolves the media provider (null when Cloudinary is not configured). */
    readonly getProvider: () => ImageProvider | null;
    /** Reads the watcher's recent runs, newest first. */
    readonly loadRecentRuns: () => Promise<readonly RecordedWatchRun[]>;
    /** Resolves the operations mailboxes. */
    readonly resolveRecipients: () => readonly string[];
    /** Sends one alert email and reports what the notification layer did with it. */
    readonly sendAlertEmail: (
        input: CloudinaryUsageAlertEmailInput
    ) => Promise<AlertEmailDisposition>;
    /** Runs the handler under the fleet-wide cron session lock (`withCronLock`). */
    readonly withCronLock: typeof withCronLock;
    /** Current threshold, read per run so an env change applies on redeploy. */
    readonly getThresholdPercent: () => number;
    /** Cloud name reported alongside the reading (shared accounts show up here). */
    readonly getCloudName: () => string | null;
}

/** Formats a percentage for messages. */
function pct(value: number): string {
    return `${value.toFixed(2)}%`;
}

/** Elapsed milliseconds since the run started. */
function elapsed(ctx: CronJobContext): number {
    return Date.now() - ctx.startedAt.getTime();
}

/** Production collaborators. Exported so a test can read the email they really send. */
export const cloudinaryUsageWatchDeps: CloudinaryUsageWatchDeps = {
    getProvider: getMediaProvider,
    loadRecentRuns: async () => {
        const { items } = await cronRunModel.listRuns({
            jobName: CLOUDINARY_USAGE_WATCH_JOB_NAME,
            page: 1,
            pageSize: RECENT_RUNS_SCANNED
        });
        return items;
    },
    resolveRecipients: resolveOpsRecipients,
    sendAlertEmail: async ({ recipientEmail, reading, thresholdPercent }) => {
        const outcome = await trySendNotification({
            type: NotificationType.ADMIN_SYSTEM_EVENT,
            recipientEmail,
            recipientName: 'Admin',
            userId: null,
            severity: reading.usedPercent >= 100 ? 'critical' : 'warning',
            eventDetails: {
                eventType: 'cloudinary_usage_threshold',
                message: `Cloudinary${reading.cloudName ? ` (${reading.cloudName})` : ''} is at ${pct(reading.usedPercent)} of its credit limit (${reading.creditsUsed} of ${reading.creditsLimit} credits), at or above the ${thresholdPercent}% alert threshold. At 100% new uploads stop: see docs/runbooks/cloudinary-incidents.md (pause new video uploads).`,
                creditsUsed: reading.creditsUsed,
                creditsLimit: reading.creditsLimit,
                usedPercent: reading.usedPercent,
                thresholdPercent,
                plan: reading.plan,
                cloudName: reading.cloudName,
                adminUrl: buildAdminPanelUrl({
                    adminUrl: env.HOSPEDA_ADMIN_URL,
                    target: { screen: 'cloudinaryUsage' }
                }),
                timestamp: new Date().toISOString()
            }
        });
        return outcome.disposition ?? (outcome.delivered ? 'sent' : 'error');
    },
    withCronLock,
    getThresholdPercent: () => env.HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT,
    getCloudName: () => env.HOSPEDA_CLOUDINARY_CLOUD_NAME ?? null
};

/**
 * Builds the watcher job over the given collaborators.
 *
 * @param input.deps - Collaborators (defaults to production wiring).
 * @returns The cron job definition.
 */
export function createCloudinaryUsageWatchJob({
    deps = cloudinaryUsageWatchDeps
}: {
    readonly deps?: CloudinaryUsageWatchDeps;
} = {}): CronJobDefinition {
    return {
        name: CLOUDINARY_USAGE_WATCH_JOB_NAME,
        description:
            'Hourly Cloudinary credit usage check; alerts (admin page, email, Sentry) at the threshold',
        schedule: '17 * * * *',
        enabled: true,
        timeoutMs: 60_000,
        handler: async (ctx): Promise<CronJobResult> => {
            const lock = await deps.withCronLock({
                name: CLOUDINARY_USAGE_WATCH_JOB_NAME,
                runId: ctx.runId,
                startedAt: ctx.startedAt,
                executionMode: ctx.executionMode,
                handler: () => runWatch({ ctx, deps })
            });
            if (lock.acquired) return lock.completion;
            ctx.logger.warn('Cloudinary usage watch skipped: another run holds the lock', {
                holderRunId: lock.holderRunId
            });
            // The admin page ignores runs with this marker (`isLockSkippedRun`), so a
            // skip never hides a previous failed or partial run.
            return {
                success: true,
                message: 'Skipped: another run is in progress',
                processed: 0,
                errors: 0,
                durationMs: elapsed(ctx),
                details: {
                    skipped: true,
                    reason: LOCK_NOT_ACQUIRED_REASON,
                    holderRunId: lock.holderRunId
                }
            };
        }
    };
}

/**
 * One watcher run (called while holding the advisory lock).
 *
 * @param input.ctx - Cron context.
 * @param input.deps - Collaborators.
 * @returns The cron result.
 */
async function runWatch({
    ctx,
    deps
}: {
    readonly ctx: CronJobContext;
    readonly deps: CloudinaryUsageWatchDeps;
}): Promise<CronJobResult> {
    const { logger, startedAt, dryRun } = ctx;
    const thresholdPercent = deps.getThresholdPercent();

    const provider = deps.getProvider();
    if (!provider || !supportsUsageReport(provider)) {
        logger.warn('Cloudinary usage watch skipped: no usage-reporting media provider');
        return {
            success: true,
            message: 'Skipped: Cloudinary is not configured',
            processed: 0,
            errors: 0,
            durationMs: elapsed(ctx),
            details: { skipped: true, reason: 'no-provider', thresholdPercent }
        };
    }

    let report: Awaited<ReturnType<typeof provider.getUsage>>;
    try {
        report = await provider.getUsage();
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error(
            'Cloudinary usage check failed',
            { error: message, thresholdPercent },
            { capture: true }
        );
        return {
            success: false,
            message: `Cloudinary usage check failed: ${message}`,
            processed: 0,
            errors: 1,
            durationMs: elapsed(ctx),
            details: { thresholdPercent, error: message }
        };
    }

    let previous: CloudinaryUsageWatchDetails | null = null;
    try {
        previous = findLatestWatchState({ runs: await deps.loadRecentRuns() })?.details ?? null;
    } catch (error) {
        // Without history the run treats itself as a crossing: one extra alert at
        // worst, never a missed one.
        logger.warn('Cloudinary usage watch could not read its previous state', {
            error: error instanceof Error ? error.message : String(error)
        });
    }

    const reading: CloudinaryUsageReading = { ...report, cloudName: deps.getCloudName() };
    const alertState = evaluateAlertState({
        usedPercent: reading.usedPercent,
        thresholdPercent
    });
    const now = new Date();
    const severity = alertSeverityOf({ usedPercent: reading.usedPercent });
    const actions = decideAlertActions({ alertState, severity, previous, now });
    const summary = `Cloudinary usage ${pct(reading.usedPercent)} (${reading.creditsUsed}/${reading.creditsLimit} credits), threshold ${thresholdPercent}%: ${alertState === 'alert' ? `alert (${severity})` : 'ok'}`;

    if (dryRun) {
        return {
            success: true,
            message: `Dry-run: ${summary}`,
            processed: 1,
            errors: 0,
            durationMs: elapsed(ctx),
            details: { dryRun: true, reading, thresholdPercent, alertState, ...actions }
        };
    }

    if (actions.captureSentry) {
        logger.error(
            severity === 'critical'
                ? 'Cloudinary usage reached its credit limit'
                : 'Cloudinary usage crossed the alert threshold',
            {
                severity,
                usedPercent: reading.usedPercent,
                creditsUsed: reading.creditsUsed,
                creditsLimit: reading.creditsLimit,
                thresholdPercent,
                cloudName: reading.cloudName
            },
            { capture: true }
        );
    }

    let emailSettled = false;
    let emailFailed = false;
    const dispositions: AlertEmailDisposition[] = [];
    if (actions.emailDue) {
        const recipients = deps.resolveRecipients();
        if (recipients.length === 0) {
            logger.warn(
                'Cloudinary usage alert email not sent: HOSPEDA_ADMIN_NOTIFICATION_EMAILS is unset'
            );
        } else {
            for (const recipientEmail of recipients) {
                dispositions.push(
                    await deps.sendAlertEmail({ recipientEmail, reading, thresholdPercent })
                );
            }
            // One settled recipient settles the alert: resending to all would
            // double-send to the ones that already got it (or have it queued).
            emailSettled = dispositions.some((d) => SETTLED_DISPOSITIONS.has(d));
            emailFailed = dispositions.some((d) => !SETTLED_DISPOSITIONS.has(d));
            if (emailFailed) {
                logger.warn('Cloudinary usage alert email failed for some recipients', {
                    recipients: recipients.length,
                    dispositions,
                    retriedNextRun: !emailSettled
                });
            }
        }
    }

    const details: CloudinaryUsageWatchDetails & Record<string, unknown> = {
        reading,
        thresholdPercent,
        alertState,
        ...nextEpisodeState({
            alertState,
            severity,
            previous,
            sentryCaptured: actions.captureSentry,
            emailSettled,
            now
        }),
        severity: alertState === 'alert' ? severity : null,
        sentryCaptured: actions.captureSentry,
        emailDue: actions.emailDue,
        emailSettled,
        emailDispositions: dispositions
    };

    logger.info(summary, {
        alertState,
        emailSettled,
        startedAt: startedAt.toISOString()
    });

    return {
        success: true,
        message: emailFailed
            ? `${summary} (alert email not delivered to every recipient)`
            : summary,
        processed: 1,
        errors: emailFailed ? 1 : 0,
        durationMs: elapsed(ctx),
        details
    };
}

/** Registered watcher job (production wiring). */
export const cloudinaryUsageWatchJob: CronJobDefinition = createCloudinaryUsageWatchJob();
