/**
 * @file search-chat-error.ts
 * @description Classifies the AI search panel's error into readable copy
 * (SPEC-265 C3, HOS-2674). A `403 LIMIT_REACHED` is the tourist's monthly search
 * quota: it shows the at-limit message with the renewal date (or the dateless
 * calendar-month fallback while the balance is unknown), never the raw API text.
 *
 * @module lib/ai-search/search-chat-error
 */

import type { AiQuotaView } from '@/hooks/use-ai-quota-view';
import { formatAiQuotaResetDate } from '@/lib/ai-quota-reset-date';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';

/** Input of {@link resolveSearchChatError}. */
export interface ResolveSearchChatErrorInput {
    readonly error: string | null;
    readonly errorCode: string | null;
    readonly errorStatus: number | null;
    readonly locale: SupportedLocale;
    /** The viewer's search balance, once the usage endpoint answered. */
    readonly quota?: AiQuotaView;
}

/**
 * Whether the error is the viewer's own monthly search quota refusal.
 *
 * @param input.errorCode - Machine code of the SSE `error` event.
 */
export function isSearchLimitRefusal({
    errorCode
}: {
    readonly errorCode: string | null;
}): boolean {
    return errorCode === 'LIMIT_REACHED';
}

/**
 * Maps the hook's error state to the text the banner shows.
 *
 * Precedence: monthly quota refusal, then 429 (rate limit), then 5xx (service),
 * then the raw message.
 *
 * @param input - {@link ResolveSearchChatErrorInput}
 * @returns `{ message }`: the banner text, or `null` when there is no error.
 */
export function resolveSearchChatError({
    error,
    errorCode,
    errorStatus,
    locale,
    quota
}: ResolveSearchChatErrorInput): { readonly message: string | null } {
    if (!error) return { message: null };
    const { t, tPlural } = createTranslations(locale);
    if (isSearchLimitRefusal({ errorCode })) {
        if (quota?.balance.kind === 'metered') {
            const { limit } = quota.balance;
            if (limit === 0) return { message: t('aiSearch.chat.balanceNone') };
            const date = formatAiQuotaResetDate({ resetsAt: quota.resetsAt, locale });
            return {
                message: tPlural('aiSearch.chat.balanceAtLimit', limit, { limit, date })
            };
        }
        return { message: t('aiSearch.quotaExhausted') };
    }
    if (errorStatus === 429) {
        return {
            message: t('aiSearch.rateLimitError', 'Demasiadas búsquedas. Esperá un momento.')
        };
    }
    if (errorStatus !== null && errorStatus >= 500) {
        return {
            message: t(
                'aiSearch.serviceError',
                'El servicio no está disponible en este momento. Intentá de nuevo más tarde.'
            )
        };
    }
    return { message: error };
}
