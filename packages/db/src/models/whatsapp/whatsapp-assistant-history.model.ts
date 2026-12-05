/**
 * @file whatsapp-assistant-history.model.ts
 *
 * Retention model for the WhatsApp assistant's conversation history (HOS-2185
 * M3, spec 6.3 R-8). The history itself lives in the shared `ai_conversations`
 * and `ai_messages` tables (one rolling conversation per linked user, turns
 * tagged with a channel), so this model only prunes: it never reads or writes a
 * turn. Conversations and messages of other features (listing chat) are never
 * touched, because every statement is scoped by feature and channel.
 */

import { and, eq, inArray, lt, notExists, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { aiConversations } from '../../schemas/ai/ai_conversations.dbschema.ts';
import { aiMessages, type SelectAiMessage } from '../../schemas/ai/ai_messages.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** Rows deleted per statement; keeps each transaction and its locks short. */
export const DEFAULT_HISTORY_DELETE_BATCH_SIZE = 500;

/** Input of {@link WhatsappAssistantHistoryModel.deleteMessagesOlderThan}. */
export interface DeleteHistoryMessagesOlderThanInput {
    /** Messages created before this instant are deleted. */
    readonly cutoff: Date;
    /** `ai_conversations.feature` of the assistant. */
    readonly feature: string;
    /** `ai_messages.channel` of its turns. */
    readonly channel: string;
    /** Rows per statement (default {@link DEFAULT_HISTORY_DELETE_BATCH_SIZE}). */
    readonly batchSize?: number;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappAssistantHistoryModel.deleteEmptyConversations}. */
export interface DeleteEmptyHistoryConversationsInput {
    /** Only conversations created before this instant are candidates. */
    readonly cutoff: Date;
    /** `ai_conversations.feature` of the assistant. */
    readonly feature: string;
    /** Rows per statement (default {@link DEFAULT_HISTORY_DELETE_BATCH_SIZE}). */
    readonly batchSize?: number;
    readonly tx?: DrizzleClient;
}

/** Model that prunes the WhatsApp assistant's rows of `ai_messages` / `ai_conversations`. */
export class WhatsappAssistantHistoryModel extends BaseModelImpl<SelectAiMessage> {
    protected table = aiMessages;
    public entityName = 'whatsappAssistantHistory';

    protected getTableName(): string {
        return 'aiMessages';
    }

    /**
     * Deletes the assistant's messages created before the cutoff, in batches.
     * Hard delete: the retention window is a privacy bound, so soft-deleted
     * rows go too. Messages of another channel, or of a conversation of another
     * feature, are never matched.
     *
     * @returns The number of deleted messages.
     * @throws DbError if a delete fails.
     */
    async deleteMessagesOlderThan(input: DeleteHistoryMessagesOlderThanInput): Promise<number> {
        const batchSize = input.batchSize ?? DEFAULT_HISTORY_DELETE_BATCH_SIZE;
        const context = {
            cutoff: input.cutoff.toISOString(),
            feature: input.feature,
            channel: input.channel
        };
        try {
            const client = this.getClient(input.tx);
            let total = 0;
            for (;;) {
                const batch = client
                    .select({ id: aiMessages.id })
                    .from(aiMessages)
                    .innerJoin(aiConversations, eq(aiMessages.conversationId, aiConversations.id))
                    .where(
                        and(
                            eq(aiMessages.channel, input.channel),
                            eq(aiConversations.feature, input.feature),
                            lt(aiMessages.createdAt, input.cutoff)
                        )
                    )
                    .limit(batchSize);
                const rows = await client
                    .delete(aiMessages)
                    .where(inArray(aiMessages.id, batch))
                    .returning({ id: aiMessages.id });
                total += rows.length;
                if (rows.length < batchSize) break;
            }
            logWhatsappOk({
                entity: this.entityName,
                method: 'deleteMessagesOlderThan',
                context,
                result: { deleted: total }
            });
            return total;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'deleteMessagesOlderThan',
                context,
                error
            });
        }
    }

    /**
     * Deletes the assistant's conversations that hold no message and were
     * created before the cutoff, in batches. The age condition keeps a
     * conversation that was just created and is about to receive its first turn.
     *
     * @returns The number of deleted conversations.
     * @throws DbError if a delete fails.
     */
    async deleteEmptyConversations(input: DeleteEmptyHistoryConversationsInput): Promise<number> {
        const batchSize = input.batchSize ?? DEFAULT_HISTORY_DELETE_BATCH_SIZE;
        const context = { cutoff: input.cutoff.toISOString(), feature: input.feature };
        try {
            const client = this.getClient(input.tx);
            let total = 0;
            for (;;) {
                const batch = client
                    .select({ id: aiConversations.id })
                    .from(aiConversations)
                    .where(
                        and(
                            eq(aiConversations.feature, input.feature),
                            lt(aiConversations.createdAt, input.cutoff),
                            notExists(
                                client
                                    .select({ one: sql`1` })
                                    .from(aiMessages)
                                    .where(eq(aiMessages.conversationId, aiConversations.id))
                            )
                        )
                    )
                    .limit(batchSize);
                const rows = await client
                    .delete(aiConversations)
                    .where(inArray(aiConversations.id, batch))
                    .returning({ id: aiConversations.id });
                total += rows.length;
                if (rows.length < batchSize) break;
            }
            logWhatsappOk({
                entity: this.entityName,
                method: 'deleteEmptyConversations',
                context,
                result: { deleted: total }
            });
            return total;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'deleteEmptyConversations',
                context,
                error
            });
        }
    }
}

/** Singleton instance, like the other WhatsApp models. */
export const whatsappAssistantHistoryModel = new WhatsappAssistantHistoryModel();
