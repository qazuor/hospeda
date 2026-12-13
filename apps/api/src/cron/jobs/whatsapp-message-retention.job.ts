/**
 * WhatsApp Message Retention Job (HOS-2185 T-027; spec 6.3, R-8)
 *
 * Prunes the transient WhatsApp assistant tables:
 * - inbound and outbound messages older than 30 days;
 * - the assistant's conversation history (`ai_messages` of the WhatsApp channel,
 *   then the `ai_conversations` of its feature left empty) older than 30 days;
 * - link codes used or expired more than 1 day ago;
 * - pending actions resolved or expired more than 1 day ago.
 *
 * It never touches `whatsapp_link`: a link is the user's consent record and is
 * only ended by an explicit revoke. A dry run deletes nothing and reports the
 * cutoffs it would apply (the models expose no count, so no row total).
 * Idempotent: a second run over the same instant finds nothing to delete.
 *
 * Schedule: daily at 4:35, inside the off-peak maintenance band and on its own
 * minute, after `session-recording-retention` (4:25).
 *
 * @module cron/jobs/whatsapp-message-retention
 */

import type { CronJobDefinition } from '../types.js';

/** Retention of inbound and outbound messages, in days (spec 6.3). */
const MESSAGE_RETENTION_DAYS = 30;

/** Retention of used/expired link codes and resolved/expired pending actions, in days. */
const TRANSIENT_STATE_RETENTION_DAYS = 1;

const DAY_MS = 86_400_000;

/** Job definition. */
export const whatsappMessageRetentionJob: CronJobDefinition = {
    name: 'whatsapp-message-retention',
    description:
        'Delete WhatsApp messages and assistant history older than 30 days and spent link codes and pending actions older than 1 day (HOS-2185)',
    schedule: '35 4 * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        const messageCutoff = new Date(startedAt.getTime() - MESSAGE_RETENTION_DAYS * DAY_MS);
        const stateCutoff = new Date(startedAt.getTime() - TRANSIENT_STATE_RETENTION_DAYS * DAY_MS);

        try {
            const cutoffs = {
                messageCutoff: messageCutoff.toISOString(),
                stateCutoff: stateCutoff.toISOString(),
                messageRetentionDays: MESSAGE_RETENTION_DAYS,
                stateRetentionDays: TRANSIENT_STATE_RETENTION_DAYS
            };

            if (dryRun) {
                logger.info('WhatsApp message retention dry run', { dryRun, ...cutoffs });
                return {
                    success: true,
                    message: `Dry run - would delete WhatsApp messages and assistant history older than ${MESSAGE_RETENTION_DAYS} days and spent link codes and pending actions older than ${TRANSIENT_STATE_RETENTION_DAYS} day`,
                    processed: 0,
                    errors: 0,
                    durationMs: Date.now() - startedAt.getTime(),
                    details: { dryRun, ...cutoffs }
                };
            }

            // Lazy import keeps the DB singleton out of module top-level (Vitest
            // fork contamination, same as mcp-audit-retention).
            const {
                whatsappInboundMessageModel,
                whatsappOutboundMessageModel,
                whatsappLinkCodeModel,
                whatsappPendingActionModel,
                whatsappAssistantHistoryModel
            } = await import('@repo/db');
            const { WHATSAPP_HISTORY_FEATURE, WHATSAPP_HISTORY_CHANNEL } = await import(
                '../../whatsapp/agent/history-store.js'
            );

            const inboundDeleted = await whatsappInboundMessageModel.deleteOlderThan({
                cutoff: messageCutoff
            });
            const outboundDeleted = await whatsappOutboundMessageModel.deleteOlderThan({
                cutoff: messageCutoff
            });
            // History: the messages first, then the conversations they left empty.
            const historyMessagesDeleted =
                await whatsappAssistantHistoryModel.deleteMessagesOlderThan({
                    cutoff: messageCutoff,
                    feature: WHATSAPP_HISTORY_FEATURE,
                    channel: WHATSAPP_HISTORY_CHANNEL
                });
            const historyConversationsDeleted =
                await whatsappAssistantHistoryModel.deleteEmptyConversations({
                    cutoff: messageCutoff,
                    feature: WHATSAPP_HISTORY_FEATURE
                });
            const linkCodesDeleted = await whatsappLinkCodeModel.deleteStale({
                cutoff: stateCutoff
            });
            const pendingActionsDeleted = await whatsappPendingActionModel.deleteStale({
                cutoff: stateCutoff
            });
            const total =
                inboundDeleted +
                outboundDeleted +
                historyMessagesDeleted +
                historyConversationsDeleted +
                linkCodesDeleted +
                pendingActionsDeleted;
            const details = {
                dryRun,
                ...cutoffs,
                inboundDeleted,
                outboundDeleted,
                historyMessagesDeleted,
                historyConversationsDeleted,
                linkCodesDeleted,
                pendingActionsDeleted
            };

            logger.info('WhatsApp message retention completed', details);

            return {
                success: true,
                message: `Deleted ${total} WhatsApp rows (${inboundDeleted} inbound, ${outboundDeleted} outbound, ${historyMessagesDeleted} history messages, ${historyConversationsDeleted} history conversations, ${linkCodesDeleted} link codes, ${pendingActionsDeleted} pending actions)`,
                processed: total,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('WhatsApp message retention failed', { error: errorMessage });
            return {
                success: false,
                message: `WhatsApp message retention failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
