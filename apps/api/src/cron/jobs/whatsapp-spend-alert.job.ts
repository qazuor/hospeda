/**
 * WhatsApp Spend Alert Cron Job (HOS-3020)
 *
 * Hourly estimate of what Meta charges the WhatsApp Business account in the
 * Argentina calendar month. Each threshold of the `whatsapp.spendAlert` setting
 * fires ONCE per month: a row in `whatsapp_spend_alert` (what the admin notice
 * reads), an email and a Sentry capture. A billable message whose category has no
 * price loaded fires its own alert once per month, so an empty price table cannot
 * silence the watch. Nothing is ever blocked: there is no brake.
 *
 * The row is claimed first (unique per month and threshold), then every row of
 * the month without `email_sent_at` is emailed, so a failed send is retried on
 * the next run. `withCronLock` keeps a manual trigger or a rollout's second
 * container from emailing twice.
 *
 * Manually dispatchable with `hops cron-trigger whatsapp-spend-alert`.
 *
 * @module cron/jobs/whatsapp-spend-alert
 */

import {
    type SelectWhatsappSpendAlert,
    type WhatsappMessagePricingModel,
    type WhatsappSpendAlertModel,
    whatsappMessagePricingModel,
    whatsappSpendAlertModel
} from '@repo/db';
import { NotificationType } from '@repo/notifications';
import type { WhatsAppSpendAlertSettings } from '@repo/schemas';
import {
    estimateWhatsAppSpend,
    PlatformSettingsService,
    type WhatsAppSpendEstimate,
    type WhatsAppSpendMonth
} from '@repo/service-core';
import { env } from '../../utils/env.js';
import { apiLogger } from '../../utils/logger.js';
import { trySendNotification } from '../../utils/notification-helper.js';
import { resolveOpsRecipients } from '../../utils/ops-recipients.js';
import { evaluatedSpendMonths } from '../../whatsapp/spend/spend-month.js';
import { withCronLock } from '../cron-lock.js';
import type { CronJobContext, CronJobDefinition, CronJobResult } from '../types.js';

/** Job name. */
export const WHATSAPP_SPEND_ALERT_JOB_NAME = 'whatsapp-spend-alert';

/** Admin page linked from the alert email. */
const ADMIN_PAGE_PATH = '/ai/whatsapp-spend';

/** Input of the alert email sender. */
export interface SpendAlertEmailInput {
    readonly recipientEmail: string;
    readonly alert: SelectWhatsappSpendAlert;
}

/** Collaborators of the job, injectable so tests drive every branch. */
export interface WhatsAppSpendAlertDeps {
    readonly loadSettings: () => Promise<WhatsAppSpendAlertSettings | null>;
    readonly pricing: Pick<WhatsappMessagePricingModel, 'countBillableByCategory'>;
    readonly alerts: Pick<WhatsappSpendAlertModel, 'claim' | 'listByMonth' | 'markEmailSent'>;
    /** The operations mailboxes, used when the setting names nobody. */
    readonly resolveFallbackRecipients: () => readonly string[];
    /** Sends one email. `true` when it must not be sent again. */
    readonly sendAlertEmail: (input: SpendAlertEmailInput) => Promise<boolean>;
    readonly withCronLock: typeof withCronLock;
}

/** Formats micro-USD as `USD 12.34`. */
function usd(microUsd: number): string {
    return `USD ${(microUsd / 1_000_000).toFixed(2)}`;
}

/** The sentence of one alert, used by the email. */
function alertMessage(alert: SelectWhatsappSpendAlert): string {
    if (alert.thresholdMicroUsd === 0) {
        return `Meta is charging for WhatsApp messages with no price loaded (${alert.unpricedMessages} billable messages in ${alert.month}), so the spend estimate is incomplete. Load the category prices in the admin.`;
    }
    return `The estimated Meta spend of the Hospeda WhatsApp account reached ${usd(alert.spendMicroUsd)} in ${alert.month}, over the ${usd(alert.thresholdMicroUsd)} threshold. Nothing was blocked.`;
}

/** Production collaborators. */
const defaultDeps: WhatsAppSpendAlertDeps = {
    loadSettings: () =>
        new PlatformSettingsService({ logger: apiLogger }).getWhatsAppSpendAlertSettings(),
    pricing: whatsappMessagePricingModel,
    alerts: whatsappSpendAlertModel,
    resolveFallbackRecipients: resolveOpsRecipients,
    sendAlertEmail: async ({ recipientEmail, alert }) => {
        const outcome = await trySendNotification({
            type: NotificationType.ADMIN_SYSTEM_EVENT,
            recipientEmail,
            recipientName: 'Admin',
            userId: null,
            severity: 'warning',
            eventDetails: {
                eventType: 'whatsapp_spend_threshold',
                message: alertMessage(alert),
                month: alert.month,
                thresholdUsd: alert.thresholdMicroUsd / 1_000_000,
                estimatedSpendUsd: alert.spendMicroUsd / 1_000_000,
                adminUrl: `${env.HOSPEDA_ADMIN_URL}${ADMIN_PAGE_PATH}`,
                timestamp: new Date().toISOString()
            }
        });
        const disposition = outcome.disposition ?? (outcome.delivered ? 'sent' : 'error');
        // `send-failed` is queued for retry by the notification layer itself.
        return disposition !== 'error' && disposition !== 'unavailable';
    },
    withCronLock
};

/** Claims every alert the month's estimate calls for; returns how many are new. */
async function claimAlerts({
    ctx,
    deps,
    period,
    estimate,
    thresholdsMicroUsd
}: {
    readonly ctx: CronJobContext;
    readonly deps: WhatsAppSpendAlertDeps;
    readonly period: WhatsAppSpendMonth;
    readonly estimate: WhatsAppSpendEstimate;
    readonly thresholdsMicroUsd: readonly number[];
}): Promise<number> {
    const due = thresholdsMicroUsd.filter((value) => estimate.estimatedSpendMicroUsd >= value);
    if (estimate.unpricedMessages > 0) due.push(0);

    let fired = 0;
    for (const thresholdMicroUsd of due) {
        const created = await deps.alerts.claim({
            month: period.month,
            thresholdMicroUsd,
            spendMicroUsd: estimate.estimatedSpendMicroUsd,
            unpricedMessages: estimate.unpricedMessages
        });
        if (!created) continue;
        fired += 1;
        ctx.logger.error(
            thresholdMicroUsd === 0
                ? 'WhatsApp billable messages have no price loaded'
                : 'WhatsApp spend crossed a monthly threshold',
            {
                month: period.month,
                thresholdMicroUsd,
                spendMicroUsd: estimate.estimatedSpendMicroUsd,
                unpricedMessages: estimate.unpricedMessages
            },
            { capture: true }
        );
    }
    return fired;
}

/** Emails every alert of the month that has not been sent yet. */
async function sendPending({
    ctx,
    deps,
    month,
    recipients
}: {
    readonly ctx: CronJobContext;
    readonly deps: WhatsAppSpendAlertDeps;
    readonly month: string;
    readonly recipients: readonly string[];
}): Promise<{ readonly sent: number; readonly failed: number }> {
    const pending = await deps.alerts.listByMonth({ month, unsentOnly: true });
    if (pending.length > 0 && recipients.length === 0) {
        ctx.logger.warn(
            'WhatsApp spend alert email not sent: no recipients (setting and HOSPEDA_ADMIN_NOTIFICATION_EMAILS are empty)'
        );
        return { sent: 0, failed: pending.length };
    }

    let sent = 0;
    let failed = 0;
    for (const alert of pending) {
        let settled = false;
        for (const recipientEmail of recipients) {
            // One settled recipient settles the alert: resending to all would
            // double-send to the ones that already got it.
            settled = (await deps.sendAlertEmail({ recipientEmail, alert })) || settled;
        }
        if (settled) {
            await deps.alerts.markEmailSent({ id: alert.id, sentAt: new Date() });
            sent += 1;
        } else {
            failed += 1;
        }
    }
    return { sent, failed };
}

/** One run, called while holding the advisory lock. */
async function runAlert({
    ctx,
    deps
}: {
    readonly ctx: CronJobContext;
    readonly deps: WhatsAppSpendAlertDeps;
}): Promise<CronJobResult> {
    const { startedAt, dryRun, logger } = ctx;
    const elapsed = () => Date.now() - startedAt.getTime();

    const settings = await deps.loadSettings();
    if (!settings) {
        logger.error(
            'WhatsApp spend is not being watched: the whatsapp.spendAlert setting is missing or invalid',
            {},
            { capture: true }
        );
        return {
            success: false,
            message: 'The whatsapp.spendAlert setting is missing or invalid',
            processed: 0,
            errors: 1,
            durationMs: elapsed()
        };
    }

    const recipients =
        settings.recipients.length > 0 ? settings.recipients : deps.resolveFallbackRecipients();
    const months: Record<string, unknown>[] = [];
    let fired = 0;
    let sent = 0;
    let failed = 0;

    for (const period of evaluatedSpendMonths({ now: startedAt })) {
        const counts = await deps.pricing.countBillableByCategory({
            from: period.from,
            to: period.to
        });
        const estimate = estimateWhatsAppSpend({
            counts,
            pricesMicroUsd: settings.pricesMicroUsd
        });
        months.push({
            month: period.month,
            estimatedSpendMicroUsd: estimate.estimatedSpendMicroUsd,
            billableMessages: estimate.billableMessages,
            unpricedMessages: estimate.unpricedMessages
        });
        if (dryRun) continue;

        fired += await claimAlerts({
            ctx,
            deps,
            period,
            estimate,
            thresholdsMicroUsd: settings.thresholdsMicroUsd
        });
        const emails = await sendPending({ ctx, deps, month: period.month, recipients });
        sent += emails.sent;
        failed += emails.failed;
    }

    const message = `${dryRun ? 'Dry-run: ' : ''}WhatsApp spend checked: ${fired} new alerts, ${sent} emailed, ${failed} email pending`;
    logger.info(message, { months });
    return {
        success: true,
        message,
        processed: months.length,
        errors: failed,
        durationMs: elapsed(),
        details: { dryRun, months, fired, sent, failed }
    };
}

/**
 * Builds the job over the given collaborators.
 *
 * @param input.deps - Collaborators (defaults to production wiring).
 * @returns The cron job definition.
 */
export function createWhatsAppSpendAlertJob({
    deps = defaultDeps
}: {
    readonly deps?: WhatsAppSpendAlertDeps;
} = {}): CronJobDefinition {
    return {
        name: WHATSAPP_SPEND_ALERT_JOB_NAME,
        description:
            'Hourly estimate of the monthly Meta WhatsApp spend; alerts by email and in the admin at each threshold (HOS-3020)',
        schedule: '41 * * * *',
        enabled: true,
        timeoutMs: 60_000,
        handler: async (ctx): Promise<CronJobResult> => {
            const lock = await deps.withCronLock({
                name: WHATSAPP_SPEND_ALERT_JOB_NAME,
                runId: ctx.runId,
                startedAt: ctx.startedAt,
                executionMode: ctx.executionMode,
                handler: () => runAlert({ ctx, deps })
            });
            if (lock.acquired) return lock.completion;
            return {
                success: true,
                message: 'Skipped: another run is in progress',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - ctx.startedAt.getTime(),
                details: { skipped: true, holderRunId: lock.holderRunId }
            };
        }
    };
}

/** Registered job (production wiring). */
export const whatsappSpendAlertJob: CronJobDefinition = createWhatsAppSpendAlertJob();
