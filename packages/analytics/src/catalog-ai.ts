import { z } from 'zod';

const idSchema = z.string().min(1);
const localeSchema = z.string().min(2).max(8).optional();
const nullableStringSchema = z.string().min(1).nullable().optional();
const countSchema = z.number().int().nonnegative();

/**
 * Closed Zod schemas for the AI chat and AI infrastructure analytics events.
 *
 * Keys are the literal event names (not `AnalyticsEvents.*`) so this file does
 * not import `catalog.ts`; `AnalyticsEventSchemas` spreads this map into the full
 * catalog, and `AnalyticsEvents` stays the single list of names.
 */
export const AiAnalyticsEventSchemas = {
    ai_chat_opened: z.object({
        accommodation_id: idSchema,
        locale: localeSchema,
        messages_count: countSchema.optional()
    }),
    /*
     * HOS-2674: the tourist clicked the paid-plan upsell shown by the monthly AI
     * quota counter (near the limit or at it). `kind` is the quota it sits under.
     */
    ai_quota_counter_upsell_clicked: z.object({
        kind: z.enum(['chat', 'search']),
        locale: localeSchema
    }),
    /*
     * HOS-2674: the listing owner's chat quota ran out and the tourist clicked the
     * "Consultar" button that replaces the chat.
     */
    ai_chat_owner_limit_consult_clicked: z.object({
        listing_id: idSchema,
        vertical: z.enum(['accommodation', 'experience', 'venue']),
        locale: localeSchema
    }),
    ai_chat_cap_reached: z.object({
        accommodation_id: idSchema,
        locale: localeSchema,
        messages_count: countSchema.optional()
    }),
    ai_chat_message_sent: z.object({
        accommodation_id: idSchema,
        conversation_id: idSchema.nullable().optional(),
        locale: localeSchema,
        messages_count: countSchema.optional()
    }),
    ai_chat_moderation_blocked: z.object({
        accommodation_id: idSchema,
        conversation_id: idSchema.nullable().optional(),
        locale: localeSchema
    }),
    ai_chat_response_completed: z.object({
        accommodation_id: idSchema,
        completion_tokens: countSchema.optional(),
        locale: localeSchema,
        model: nullableStringSchema,
        prompt_tokens: countSchema.optional(),
        provider: nullableStringSchema
    }),
    ai_fallback: z.object({
        feature: z.string().min(1),
        from_provider: z.string().min(1),
        to_provider: z.string().min(1)
    }),
    ai_call_exhausted: z.object({
        feature: z.string().min(1)
    }),
    ai_kill_switch_hit: z.object({
        feature: z.string().min(1)
    }),
    ai_moderation_blocked: z.object({
        direction: z.string().min(1),
        feature: z.string().min(1)
    }),
    ai_feature_used: z.object({
        feature: z.string().min(1),
        provider: nullableStringSchema
    })
} as const;
