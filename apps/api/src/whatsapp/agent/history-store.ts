/**
 * Rolling conversation history for the WhatsApp assistant (HOS-2185 T-038,
 * spec 6.5 History).
 *
 * One `ai_conversations` row per linked user with `feature =
 * 'whatsapp_assistant'`; turns are `ai_messages` rows tagged
 * `channel = 'whatsapp'`, tool calls stored on the assistant row (T-013).
 * Conversations of other features (listing chat) are never read or written.
 *
 * Storage sits behind {@link HistoryStorePort}; the default is a thin Drizzle
 * adapter resolved lazily so importing this module needs no database.
 *
 * Decision: there is no unique index on (user, feature), so two simultaneous
 * first messages may each create a conversation. Lookup always takes the
 * OLDEST one, so the duplicates converge on a single conversation afterwards.
 *
 * @module whatsapp/agent/history-store
 */

import {
    type AiMessageToolCall,
    aiConversations,
    aiMessages,
    and,
    asc,
    desc,
    eq,
    getDb,
    isNull
} from '@repo/db';

/** `ai_conversations.feature` of the WhatsApp assistant. */
export const WHATSAPP_HISTORY_FEATURE = 'whatsapp_assistant' as const;

/** `ai_messages.channel` of WhatsApp turns. */
export const WHATSAPP_HISTORY_CHANNEL = 'whatsapp' as const;

/** How many messages the agent sees by default. */
export const WHATSAPP_HISTORY_WINDOW = 20;

/** One stored message as the agent consumes it. */
export interface HistoryMessage {
    readonly role: 'user' | 'assistant';
    readonly content: string;
    /** Tool calls of an assistant turn, `null` otherwise. */
    readonly toolCalls: readonly AiMessageToolCall[] | null;
}

/** A row handed to the port for insertion. */
export interface HistoryMessageInsert {
    readonly role: 'user' | 'assistant';
    readonly content: string;
    readonly toolCalls: readonly AiMessageToolCall[] | null;
    readonly channel: typeof WHATSAPP_HISTORY_CHANNEL;
    readonly createdAt: Date;
}

/** Storage port. */
export interface HistoryStorePort {
    /** Oldest live conversation of the user for the feature, or `null`. */
    readonly findConversationId: (input: {
        readonly userId: string;
        readonly feature: string;
    }) => Promise<string | null>;
    readonly createConversation: (input: {
        readonly userId: string;
        readonly feature: string;
    }) => Promise<string>;
    readonly insertMessages: (input: {
        readonly conversationId: string;
        readonly messages: readonly HistoryMessageInsert[];
    }) => Promise<void>;
    /** Live user/assistant messages, NEWEST first. */
    readonly listRecentMessages: (input: {
        readonly conversationId: string;
        readonly limit: number;
    }) => Promise<
        readonly {
            readonly role: string;
            readonly content: string;
            readonly toolCalls: readonly AiMessageToolCall[] | null;
        }[]
    >;
}

/** Injectable dependencies. */
export interface HistoryStoreDeps {
    readonly port: HistoryStorePort;
    readonly now: () => Date;
}

/** Drizzle-backed port. */
const drizzlePort: HistoryStorePort = {
    async findConversationId({ userId, feature }) {
        const rows = await getDb()
            .select({ id: aiConversations.id })
            .from(aiConversations)
            .where(
                and(
                    eq(aiConversations.userId, userId),
                    eq(aiConversations.feature, feature),
                    isNull(aiConversations.deletedAt)
                )
            )
            .orderBy(asc(aiConversations.createdAt))
            .limit(1);
        return rows[0]?.id ?? null;
    },
    async createConversation({ userId, feature }) {
        const rows = await getDb()
            .insert(aiConversations)
            .values({ userId, feature, title: null })
            .returning({ id: aiConversations.id });
        const id = rows[0]?.id;
        if (!id) throw new Error('ai_conversations insert returned no row');
        return id;
    },
    async insertMessages({ conversationId, messages }) {
        await getDb()
            .insert(aiMessages)
            .values(
                messages.map((m) => ({
                    conversationId,
                    role: m.role,
                    content: m.content,
                    toolCalls: m.toolCalls ? [...m.toolCalls] : null,
                    channel: m.channel,
                    createdAt: m.createdAt
                }))
            );
    },
    async listRecentMessages({ conversationId, limit }) {
        const rows = await getDb()
            .select({
                role: aiMessages.role,
                content: aiMessages.content,
                toolCalls: aiMessages.toolCalls
            })
            .from(aiMessages)
            .where(and(eq(aiMessages.conversationId, conversationId), isNull(aiMessages.deletedAt)))
            .orderBy(desc(aiMessages.createdAt))
            .limit(limit);
        return rows;
    }
};

const defaultDeps = (): HistoryStoreDeps => ({ port: drizzlePort, now: () => new Date() });

/**
 * Returns the user's rolling WhatsApp conversation, creating it on first use.
 *
 * @param input - The linked user's id.
 * @param deps - Injected storage and clock (defaults to the real ones).
 * @returns The conversation id.
 */
export async function getOrCreateConversation(
    input: { readonly userId: string },
    deps: HistoryStoreDeps = defaultDeps()
): Promise<{ readonly conversationId: string }> {
    const existing = await deps.port.findConversationId({
        userId: input.userId,
        feature: WHATSAPP_HISTORY_FEATURE
    });
    if (existing) return { conversationId: existing };
    const conversationId = await deps.port.createConversation({
        userId: input.userId,
        feature: WHATSAPP_HISTORY_FEATURE
    });
    return { conversationId };
}

/**
 * Appends one turn (the user's text and the assistant's answer).
 *
 * The assistant row carries the tool calls (`null` when there were none). The
 * assistant row is stamped 1 ms after the user row so ordering is stable.
 *
 * @param input - Conversation id, both texts and the tool calls of the turn.
 * @param deps - Injected storage and clock.
 */
export async function appendTurn(
    input: {
        readonly conversationId: string;
        readonly userText: string;
        readonly assistantText: string;
        readonly toolCalls: readonly AiMessageToolCall[];
    },
    deps: HistoryStoreDeps = defaultDeps()
): Promise<void> {
    const at = deps.now();
    await deps.port.insertMessages({
        conversationId: input.conversationId,
        messages: [
            {
                role: 'user',
                content: input.userText,
                toolCalls: null,
                channel: WHATSAPP_HISTORY_CHANNEL,
                createdAt: at
            },
            {
                role: 'assistant',
                content: input.assistantText,
                toolCalls: input.toolCalls.length > 0 ? input.toolCalls : null,
                channel: WHATSAPP_HISTORY_CHANNEL,
                createdAt: new Date(at.getTime() + 1)
            }
        ]
    });
}

/**
 * Appends ONE assistant-side note, with no user row (HOS-2901): the record of
 * something that happened outside the model, such as an Enviar / Cancelar tap.
 * Without it the next turn would not know the tap happened.
 *
 * @param input - Conversation id and the note text.
 * @param deps - Injected storage and clock.
 */
export async function appendNote(
    input: { readonly conversationId: string; readonly text: string },
    deps: HistoryStoreDeps = defaultDeps()
): Promise<void> {
    await deps.port.insertMessages({
        conversationId: input.conversationId,
        messages: [
            {
                role: 'assistant',
                content: input.text,
                toolCalls: null,
                channel: WHATSAPP_HISTORY_CHANNEL,
                createdAt: deps.now()
            }
        ]
    });
}

/**
 * Loads the last messages of a conversation, oldest first.
 *
 * @param input - Conversation id and window size (default
 *   {@link WHATSAPP_HISTORY_WINDOW}).
 * @param deps - Injected storage and clock.
 * @returns The messages in chronological order.
 */
export async function loadRecentMessages(
    input: { readonly conversationId: string; readonly limit?: number },
    deps: HistoryStoreDeps = defaultDeps()
): Promise<{ readonly messages: readonly HistoryMessage[] }> {
    const rows = await deps.port.listRecentMessages({
        conversationId: input.conversationId,
        limit: input.limit ?? WHATSAPP_HISTORY_WINDOW
    });
    const messages: HistoryMessage[] = [];
    for (const row of [...rows].reverse()) {
        if (row.role !== 'user' && row.role !== 'assistant') continue;
        messages.push({ role: row.role, content: row.content, toolCalls: row.toolCalls });
    }
    return { messages };
}
