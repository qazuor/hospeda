import { AI_SEARCH_CHAT_MAX_MESSAGES } from '@repo/schemas';
import type { SearchChatMessage } from '@/lib/api/search-chat-stream';

/**
 * Keep the newest messages within the search request cap, starting at a user
 * message. Inspect the role rather than assuming alternating turns: an error
 * or abort can leave a user message without an assistant reply.
 *
 * @param input.messages - The full transcript with the new user message last.
 * @returns The request history; the displayed transcript and filters are unaffected.
 */
export function trimSentHistory(input: {
    readonly messages: readonly SearchChatMessage[];
}): readonly SearchChatMessage[] {
    const { messages } = input;
    const recent = messages.slice(-AI_SEARCH_CHAT_MAX_MESSAGES);
    const firstUserIndex = recent.findIndex(({ role }) => role === 'user');
    return firstUserIndex > 0 ? recent.slice(firstUserIndex) : recent;
}
