import { describe, expect, it } from 'vitest';
import {
    appendTurn,
    getOrCreateConversation,
    type HistoryStoreDeps,
    loadRecentMessages,
    WHATSAPP_HISTORY_FEATURE,
    WHATSAPP_HISTORY_WINDOW
} from '../../../src/whatsapp/agent/history-store';

/**
 * HOS-2185 T-038: rolling conversation history. The store talks to a port;
 * the fake below enforces the same feature/user filter the real adapter does,
 * and also holds listing-chat rows to prove they are never mixed in.
 */

interface FakeConversation {
    id: string;
    userId: string;
    feature: string;
}
interface FakeMessage {
    conversationId: string;
    role: string;
    content: string;
    toolCalls: unknown;
    channel: string | null;
    createdAt: Date;
}

const makeFake = (startMs = Date.parse('2026-12-05T12:00:00Z')) => {
    const conversations: FakeConversation[] = [];
    const messages: FakeMessage[] = [];
    let clock = startMs;
    const deps: HistoryStoreDeps = {
        now: () => {
            clock += 1000;
            return new Date(clock);
        },
        port: {
            async findConversationId({ userId, feature }) {
                return (
                    conversations.find((c) => c.userId === userId && c.feature === feature)?.id ??
                    null
                );
            },
            async createConversation({ userId, feature }) {
                const id = `conv-${conversations.length + 1}`;
                conversations.push({ id, userId, feature });
                return id;
            },
            async insertMessages({ conversationId, messages: rows }) {
                for (const r of rows) messages.push({ conversationId, ...r });
            },
            async listRecentMessages({ conversationId, limit }) {
                return messages
                    .filter((m) => m.conversationId === conversationId)
                    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                    .slice(0, limit)
                    .map((m) => ({
                        role: m.role,
                        content: m.content,
                        toolCalls: m.toolCalls as never
                    }));
            }
        }
    };
    return { deps, conversations, messages };
};

describe('getOrCreateConversation', () => {
    it('reuses the same conversation on the second call', async () => {
        const { deps, conversations } = makeFake();

        const first = await getOrCreateConversation({ userId: 'u1' }, deps);
        const second = await getOrCreateConversation({ userId: 'u1' }, deps);

        expect(second.conversationId).toBe(first.conversationId);
        expect(conversations).toHaveLength(1);
        expect(conversations[0]?.feature).toBe(WHATSAPP_HISTORY_FEATURE);
    });

    it('does not reuse a listing-chat conversation of the same user', async () => {
        const { deps, conversations } = makeFake();
        conversations.push({ id: 'chat-1', userId: 'u1', feature: 'chat' });

        const result = await getOrCreateConversation({ userId: 'u1' }, deps);

        expect(result.conversationId).not.toBe('chat-1');
        expect(conversations).toHaveLength(2);
    });

    it('gives each user their own conversation', async () => {
        const { deps } = makeFake();

        const a = await getOrCreateConversation({ userId: 'u1' }, deps);
        const b = await getOrCreateConversation({ userId: 'u2' }, deps);

        expect(a.conversationId).not.toBe(b.conversationId);
    });
});

describe('appendTurn and loadRecentMessages', () => {
    it('persists the user and assistant rows tagged with the whatsapp channel', async () => {
        const { deps, messages } = makeFake();

        await appendTurn(
            { conversationId: 'c1', userText: 'hola', assistantText: 'buenas', toolCalls: [] },
            deps
        );

        expect(messages.map((m) => [m.role, m.content, m.channel])).toEqual([
            ['user', 'hola', 'whatsapp'],
            ['assistant', 'buenas', 'whatsapp']
        ]);
        expect(messages[0]?.createdAt.getTime()).toBeLessThan(
            messages[1]?.createdAt.getTime() ?? 0
        );
    });

    it('persists tool calls on the assistant row only and reads them back', async () => {
        const { deps, messages } = makeFake();
        const toolCalls = [
            {
                toolName: 'get_listing_stats',
                stepIndex: 0,
                input: { listingId: 'l1' },
                status: 'ok' as const,
                outputSummary: '12 views'
            }
        ];

        await appendTurn(
            { conversationId: 'c1', userText: 'vistas?', assistantText: '12', toolCalls },
            deps
        );
        const loaded = await loadRecentMessages({ conversationId: 'c1', limit: 10 }, deps);

        expect(messages[0]?.toolCalls).toBeNull();
        expect(loaded.messages[1]?.toolCalls).toEqual(toolCalls);
        expect(loaded.messages[0]?.toolCalls).toBeNull();
    });

    it('stores null tool calls when the turn used no tools', async () => {
        const { deps, messages } = makeFake();

        await appendTurn(
            { conversationId: 'c1', userText: 'a', assistantText: 'b', toolCalls: [] },
            deps
        );

        expect(messages[1]?.toolCalls).toBeNull();
    });

    it('returns the last N messages in chronological order', async () => {
        const { deps } = makeFake();
        for (let i = 1; i <= 5; i++) {
            await appendTurn(
                {
                    conversationId: 'c1',
                    userText: `u${i}`,
                    assistantText: `a${i}`,
                    toolCalls: []
                },
                deps
            );
        }

        const loaded = await loadRecentMessages({ conversationId: 'c1', limit: 4 }, deps);

        expect(loaded.messages.map((m) => m.content)).toEqual(['u4', 'a4', 'u5', 'a5']);
        expect(loaded.messages.map((m) => m.role)).toEqual([
            'user',
            'assistant',
            'user',
            'assistant'
        ]);
    });

    it('defaults the window to WHATSAPP_HISTORY_WINDOW', async () => {
        const { deps } = makeFake();
        for (let i = 1; i <= WHATSAPP_HISTORY_WINDOW; i++) {
            await appendTurn(
                { conversationId: 'c1', userText: `u${i}`, assistantText: `a${i}`, toolCalls: [] },
                deps
            );
        }

        const loaded = await loadRecentMessages({ conversationId: 'c1' }, deps);

        expect(WHATSAPP_HISTORY_WINDOW).toBe(20);
        expect(loaded.messages).toHaveLength(WHATSAPP_HISTORY_WINDOW);
        expect(loaded.messages.at(-1)?.content).toBe(`a${WHATSAPP_HISTORY_WINDOW}`);
    });

    it('only returns messages of the requested conversation', async () => {
        const { deps } = makeFake();
        await appendTurn(
            { conversationId: 'c1', userText: 'mine', assistantText: 'ok', toolCalls: [] },
            deps
        );
        await appendTurn(
            {
                conversationId: 'chat-1',
                userText: 'listing q',
                assistantText: 'listing a',
                toolCalls: []
            },
            deps
        );

        const loaded = await loadRecentMessages({ conversationId: 'c1', limit: 10 }, deps);

        expect(loaded.messages.map((m) => m.content)).toEqual(['mine', 'ok']);
    });
});
