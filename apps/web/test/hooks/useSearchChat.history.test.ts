import { AiSearchChatRequestSchema } from '@repo/schemas';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useSearchChat } from '@/components/ai-search/useSearchChat';
import { streamSearchChat } from '@/lib/api/search-chat-stream';

vi.mock('@/lib/api/search-chat-stream', () => ({ streamSearchChat: vi.fn() }));
vi.mock('@/lib/api/endpoints', () => ({
    accommodationsApi: { list: vi.fn().mockResolvedValue({ ok: true, data: { items: [] } }) }
}));

it.each([11, 20])('sends valid accommodation history on turn %i', async (turn) => {
    const stream = vi.mocked(streamSearchChat);
    stream.mockReset();
    stream.mockImplementation(async ({ onEvent }) => {
        if (stream.mock.calls.length === 1) {
            onEvent({
                type: 'filters',
                filters: { params: { page: 1, pageSize: 20 }, intent: { minGuests: 4 } }
            });
        }
        onEvent({ type: 'token', delta: 'Here are some options.' });
        onEvent({ type: 'done', conversationId: null });
    });
    const { result } = renderHook(() => useSearchChat({ apiUrl: 'http://localhost:3001' }));

    for (let index = 1; index <= turn; index++) {
        await act(async () => result.current.send(`Request ${index}`));
    }

    const sent = stream.mock.lastCall?.[0];
    const parsed = AiSearchChatRequestSchema.safeParse({
        messages: sent?.messages,
        currentFilters: sent?.currentFilters
    });
    expect(parsed.success, parsed.error?.message).toBe(true);
    expect(sent?.messages).toHaveLength(turn === 11 ? 21 : 29);
    expect(sent?.messages[0]?.role).toBe('user');
    expect(sent?.messages.at(-1)).toEqual({ role: 'user', content: `Request ${turn}` });
    expect(sent?.currentFilters).toEqual({ minGuests: 4 });
    expect(result.current.messages).toHaveLength(turn * 2);
});
