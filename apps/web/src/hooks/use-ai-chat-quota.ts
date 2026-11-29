/**
 * @file use-ai-chat-quota.ts
 * @description The tourist's monthly chat quota for the listing AI chat panel
 * (HOS-2674): reads the balance while the panel is open for a signed-in viewer,
 * derives the counter view and whether the viewer is out of questions, and reads
 * the balance again each time a turn finishes (answer or refusal).
 *
 * @module hooks/use-ai-chat-quota
 */

import { useEffect, useRef } from 'react';
import { isAiQuotaExhausted } from '@/components/accommodation/AiQuotaCounter';
import type { SupportedLocale } from '@/lib/i18n';
import { type AiQuotaView, useAiQuotaView } from './use-ai-quota-view';
import { type AiUsageStatus, useAiUsage } from './use-ai-usage';

/** Input of {@link useAiChatQuota}. */
export interface UseAiChatQuotaInput {
    /** Panel open AND signed-in viewer: a guest never reaches the endpoint. */
    readonly enabled: boolean;
    /** Status of the chat conversation; leaving `streaming` triggers a refresh. */
    readonly chatStatus: string;
    readonly locale: SupportedLocale;
    readonly apiUrl: string;
    /** Called when the upsell CTA is clicked. */
    readonly onUpsellClick?: () => void;
}

/** Result of {@link useAiChatQuota}. */
export interface UseAiChatQuotaResult {
    /** What the counter renders; `undefined` while loading or after a failure. */
    readonly quota: AiQuotaView | undefined;
    /** True when the viewer has no questions left (limit reached or limit 0). */
    readonly exhausted: boolean;
    readonly usageStatus: AiUsageStatus;
}

/**
 * Loads and keeps fresh the tourist chat balance.
 *
 * @param input - {@link UseAiChatQuotaInput}
 * @returns {@link UseAiChatQuotaResult}
 */
export function useAiChatQuota({
    enabled,
    chatStatus,
    locale,
    apiUrl,
    onUpsellClick
}: UseAiChatQuotaInput): UseAiChatQuotaResult {
    const usage = useAiUsage({ scope: 'tourist', enabled });
    const quota = useAiQuotaView({ usage, kind: 'chat', locale, apiUrl, onUpsellClick });
    const previousStatusRef = useRef(chatStatus);
    const { refresh } = usage;
    useEffect(() => {
        const wasStreaming = previousStatusRef.current === 'streaming';
        previousStatusRef.current = chatStatus;
        if (wasStreaming && chatStatus !== 'streaming') refresh();
    }, [chatStatus, refresh]);
    return {
        quota,
        exhausted: quota ? isAiQuotaExhausted({ balance: quota.balance }).exhausted : false,
        usageStatus: usage.status
    };
}
