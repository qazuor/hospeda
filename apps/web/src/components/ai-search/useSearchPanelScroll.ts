/**
 * @file useSearchPanelScroll.ts
 * @description Refs and effects of the AI search panel that only touch the DOM:
 * autofocus of the composer for signed-in viewers and auto-scroll to the newest
 * message or streamed token.
 *
 * @module components/ai-search/useSearchPanelScroll
 */

import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';

/** Input of {@link useSearchPanelScroll}. */
export interface UseSearchPanelScrollInput {
    /** Focus the composer once the viewer is signed in (W14). */
    readonly isAuthenticated: boolean;
    /** Conversation messages: a change re-scrolls. */
    readonly messages: ReadonlyArray<unknown>;
    /** Text streamed so far: a change re-scrolls. */
    readonly currentReply: string;
}

/** Return shape of {@link useSearchPanelScroll}. */
export interface UseSearchPanelScrollResult {
    /** Attach to the element at the bottom of the messages list. */
    readonly messagesEndRef: RefObject<HTMLDivElement | null>;
    /** Attach to the composer textarea. */
    readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
}

/**
 * Wires the panel's autofocus and auto-scroll effects.
 *
 * @param input - {@link UseSearchPanelScrollInput}
 * @returns {@link UseSearchPanelScrollResult}
 */
export function useSearchPanelScroll({
    isAuthenticated,
    messages,
    currentReply
}: UseSearchPanelScrollInput): UseSearchPanelScrollResult {
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (isAuthenticated) {
            textareaRef.current?.focus();
        }
    }, [isAuthenticated]);

    // Guard: scrollIntoView is not available in jsdom (test environment), so the
    // typeof check makes the effect a no-op in tests without extra stubs.
    // biome-ignore lint/correctness/useExhaustiveDependencies: messages + currentReply are intentional triggers (the effect re-scrolls on each new turn/token) even though it only reads the ref.
    useEffect(() => {
        if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
            messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
    }, [messages, currentReply]);

    return { messagesEndRef, textareaRef };
}
