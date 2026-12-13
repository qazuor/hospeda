import {
    type AiFeature,
    type CountingWindow,
    getLimitKeyCountingWindow,
    LimitKeyEnum
} from '@repo/schemas';

/**
 * Thrown when an AI quota reader is handed a limit key whose counting window is
 * not `calendar_month` (HOS-2783 spec 6.4). A programming error: the AI gates
 * count `ai_usage` over the calendar month and know nothing about trial windows.
 */
export class UnsupportedCountingWindowError extends Error {
    constructor(input: { readonly key: string; readonly countingWindow: CountingWindow }) {
        super(
            `AI quota key "${input.key}" counts over "${input.countingWindow}"; the AI quota readers only support "calendar_month"`
        );
        this.name = 'UnsupportedCountingWindowError';
    }
}

/**
 * Asserts that a limit key counts over the calendar month (HOS-2783 NG-5).
 *
 * @param input - `{ key }`, the limit key the caller is about to count.
 * @throws {UnsupportedCountingWindowError} When the key declares another window.
 */
export function assertCalendarMonthCountingWindow({ key }: { readonly key: string }): void {
    const countingWindow = getLimitKeyCountingWindow({ key });
    if (countingWindow !== 'calendar_month') {
        throw new UnsupportedCountingWindowError({ key, countingWindow });
    }
}

/** Catalog entitlement key required by each metered AI feature. */
export const AI_ENTITLEMENT_KEY_BY_FEATURE = {
    text_improve: 'ai_text_improve',
    chat: 'ai_chat',
    chat_venue: 'ai_chat',
    chat_experience: 'ai_chat',
    search: 'ai_search',
    support: 'ai_support',
    translate: 'ai_translate',
    accommodation_import: 'ai_accommodation_import',
    faq_draft: 'ai_faq_draft',
    whatsapp_assistant: 'whatsapp_assistant_access'
} as const satisfies Partial<Record<AiFeature, string>>;

/** Catalog monthly limit key used by each metered AI feature. */
export const AI_LIMIT_KEY_BY_FEATURE = {
    text_improve: 'max_ai_text_improve_per_month',
    chat: 'max_ai_chat_per_month',
    chat_venue: 'max_ai_chat_venue_per_month',
    chat_experience: 'max_ai_chat_experience_per_month',
    search: 'max_ai_search_per_month',
    support: 'max_ai_support_per_month',
    translate: 'max_ai_translate_per_month',
    accommodation_import: 'max_ai_accommodation_import_per_month',
    faq_draft: 'max_ai_faq_draft_per_month',
    whatsapp_assistant: 'max_whatsapp_interactions_per_month'
} as const satisfies Partial<Record<AiFeature, string>>;

/**
 * Features summed into the tourist's single monthly chat balance
 * (HOS-2674 D-1): one count across the three chat verticals, compared against
 * `max_ai_chat_consumer_per_month`. A unit test asserts it equals the values of
 * `CHAT_FEATURE_BY_ENTITY_TYPE`, so a fourth chat vertical fails the test
 * instead of silently getting its own balance.
 */
export const TOURIST_CHAT_QUOTA_FEATURES = [
    'chat',
    'chat_venue',
    'chat_experience'
] as const satisfies readonly AiFeature[];

/**
 * The per-vertical monthly limit key of the OWNER side of a listing chat. The
 * owner gate in `chat.ts` and the usage endpoint read the same map, so the
 * counter can never disagree with the gate about which limit applies.
 */
export const OWNER_CHAT_LIMIT_BY_ENTITY_TYPE = {
    accommodation: LimitKeyEnum.MAX_AI_CHAT_PER_MONTH,
    venue: LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH,
    experience: LimitKeyEnum.MAX_AI_CHAT_EXPERIENCE_PER_MONTH
} as const;
