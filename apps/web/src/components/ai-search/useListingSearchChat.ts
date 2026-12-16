/**
 * @file useListingSearchChat.ts
 * @description State of the venue / experience AI search panel (HOS-3049).
 *
 * The accommodation panel (`useSearchChat`) fetches results inside the panel.
 * The venue and experience panels do not: each turn's `filters` event carries
 * the params of the vertical's public list, and this hook turns them into the
 * URL of the listing page with those filters applied (via the web registry).
 * The listing page itself shows the results, its own filter chips and counts.
 *
 * The transport (`streamSearchChat`), the error classification and the
 * analytics event are the same as the accommodation search.
 */

import { AnalyticsEvents } from '@repo/analytics';
import {
    AI_CHAT_MAX_MESSAGES,
    type AiListingSearchIntent,
    type AiListingSearchVertical
} from '@repo/schemas';
import { useCallback, useRef, useState } from 'react';
import { LISTING_SEARCH_WEB_VERTICALS } from '@/lib/ai-search/listing-search-verticals';
import { trackEvent } from '@/lib/analytics/umami-client';
import { type SearchChatSseEvent, streamSearchChat } from '@/lib/api/search-chat-stream';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { SearchChatHistoryMessage } from './useSearchChat';

/** Parameters of {@link useListingSearchChat}. */
export interface UseListingSearchChatParams {
    readonly apiUrl: string;
    readonly locale: SupportedLocale;
    readonly vertical: AiListingSearchVertical;
}

/** State + controls returned by {@link useListingSearchChat} (RO-RO). */
export interface UseListingSearchChatReturn {
    readonly messages: ReadonlyArray<SearchChatHistoryMessage>;
    readonly currentReply: string;
    readonly isStreaming: boolean;
    /** Server conversation id of the last `done` event (best-effort, nullable). */
    readonly conversationId: string | null;
    /** Accumulated slots of the last turn, echoed back on the next one. */
    readonly intent: AiListingSearchIntent | null;
    /** Listing page URL with the last turn's filters; `null` before the first turn. */
    readonly resultsHref: string | null;
    /**
     * Parts of the last request that became neither a filter nor the search
     * text (the listing matches one text term only); shown to the user.
     */
    readonly unappliedTerms: readonly string[];
    /** How many more unapplied terms the API left out of the list (ronda 4). */
    readonly unappliedTermsOmitted: number;
    /** Model confidence of the last turn; `null` before the first turn. */
    readonly confidence: number | null;
    readonly error: string | null;
    readonly errorCode: string | null;
    readonly errorStatus: number | null;
    readonly send: (message: string) => void;
    readonly abort: () => void;
    readonly reset: () => void;
}

type State = Omit<UseListingSearchChatReturn, 'send' | 'abort' | 'reset'>;

const INITIAL_STATE: State = {
    messages: [],
    currentReply: '',
    isStreaming: false,
    conversationId: null,
    intent: null,
    resultsHref: null,
    unappliedTerms: [],
    unappliedTermsOmitted: 0,
    confidence: null,
    error: null,
    errorCode: null,
    errorStatus: null
};

/**
 * The history slice sent to the API on one turn.
 *
 * The request schema accepts at most `AI_CHAT_MAX_MESSAGES` messages, so a long
 * conversation is trimmed to its most recent turns. The accumulated filters
 * travel separately (`listingFilters`), so nothing the search applies is lost.
 * The slice always starts on a user message (an odd count ending on the new
 * one) and always ends on the new message.
 *
 * @param input.messages - The whole thread, the new user message last.
 * @returns The messages to send.
 */
export function trimSentHistory(input: {
    readonly messages: ReadonlyArray<SearchChatHistoryMessage>;
}): ReadonlyArray<SearchChatHistoryMessage> {
    const { messages } = input;
    if (messages.length <= AI_CHAT_MAX_MESSAGES) return messages;
    const keep = AI_CHAT_MAX_MESSAGES % 2 === 0 ? AI_CHAT_MAX_MESSAGES - 1 : AI_CHAT_MAX_MESSAGES;
    return messages.slice(-keep);
}

/**
 * Applies one SSE event to the state.
 *
 * @param input.state - Current state.
 * @param input.event - The event.
 * @param input.locale - Active locale (empty-answer copy, results URL).
 * @param input.vertical - The vertical (results URL builder).
 * @returns The next state.
 */
export function reduceListingSearchEvent(input: {
    readonly state: State;
    readonly event: SearchChatSseEvent;
    readonly locale: SupportedLocale;
    readonly vertical: AiListingSearchVertical;
}): State {
    const { state, event, locale, vertical } = input;
    switch (event.type) {
        case 'listing_filters':
            return {
                ...state,
                intent: event.filters.intent,
                unappliedTerms: event.filters.unappliedTerms ?? [],
                unappliedTermsOmitted: event.filters.unappliedTermsOmitted ?? 0,
                confidence: event.filters.confidence ?? null,
                resultsHref: LISTING_SEARCH_WEB_VERTICALS[vertical].buildResultsHref({
                    locale,
                    params: event.filters.params
                })
            };
        case 'token':
            return { ...state, currentReply: state.currentReply + event.delta };
        case 'done':
            if (state.currentReply.trim() === '') {
                return {
                    ...state,
                    currentReply: '',
                    isStreaming: false,
                    conversationId: event.conversationId,
                    error: createTranslations(locale).t(
                        'aiSearch.chat.errorEmptyAnswer',
                        'No pudimos generar una respuesta. Probá de nuevo en un momento.'
                    ),
                    errorCode: null,
                    errorStatus: null
                };
            }
            return {
                ...state,
                messages: [...state.messages, { role: 'assistant', content: state.currentReply }],
                currentReply: '',
                isStreaming: false,
                conversationId: event.conversationId
            };
        case 'error':
            return {
                ...state,
                currentReply: '',
                isStreaming: false,
                error: event.message,
                errorCode: event.code,
                errorStatus: null
            };
        case 'stream_error':
            return {
                ...state,
                currentReply: '',
                isStreaming: false,
                error: event.error.message,
                errorCode: event.code ?? null,
                errorStatus: event.status
            };
        default:
            // An accommodation `filters` event cannot reach a listing panel.
            return state;
    }
}

/**
 * State brain of the venue / experience AI search panel.
 *
 * @param params - See {@link UseListingSearchChatParams}.
 * @returns See {@link UseListingSearchChatReturn}.
 */
export function useListingSearchChat(
    params: UseListingSearchChatParams
): UseListingSearchChatReturn {
    const { apiUrl, locale, vertical } = params;
    const [state, setState] = useState<State>(INITIAL_STATE);
    const stateRef = useRef(state);
    stateRef.current = state;
    const abortControllerRef = useRef<AbortController | null>(null);

    const send = useCallback(
        (message: string): void => {
            abortControllerRef.current?.abort();
            const controller = new AbortController();
            abortControllerRef.current = controller;
            const current = stateRef.current;
            const messages = [...current.messages, { role: 'user' as const, content: message }];
            setState({
                ...current,
                messages,
                currentReply: '',
                isStreaming: true,
                error: null,
                errorCode: null,
                errorStatus: null
            });

            void streamSearchChat({
                apiUrl,
                messages: trimSentHistory({ messages }),
                locale,
                vertical,
                conversationId: current.conversationId,
                ...(current.intent === null ? {} : { listingFilters: current.intent }),
                signal: controller.signal,
                onEvent: (event) => {
                    if (event.type === 'error' || event.type === 'stream_error') {
                        trackEvent(AnalyticsEvents.aiSearchFailed, {
                            error_source: event.type === 'error' ? 'sse' : 'transport',
                            error_status: event.type === 'error' ? null : event.status,
                            error_code: event.type === 'error' ? event.code : null,
                            locale
                        });
                    }
                    setState((prev) =>
                        reduceListingSearchEvent({ state: prev, event, locale, vertical })
                    );
                }
            }).catch(() => {
                // streamSearchChat reports every failure as an event.
            });
        },
        [apiUrl, locale, vertical]
    );

    const abort = useCallback((): void => {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setState((prev) => {
            if (!prev.isStreaming) return prev;
            const partial = prev.currentReply.trim();
            const messages = partial
                ? [...prev.messages, { role: 'assistant' as const, content: partial }]
                : prev.messages;
            return { ...prev, messages, isStreaming: false, currentReply: '' };
        });
    }, []);

    const reset = useCallback((): void => {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setState(INITIAL_STATE);
    }, []);

    return { ...state, send, abort, reset };
}
