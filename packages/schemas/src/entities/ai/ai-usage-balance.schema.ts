import { z } from 'zod';
import { LimitKeyEnum } from '../../catalog/key-enums.js';

/**
 * Monthly AI quota balance contract (HOS-2674).
 *
 * Response shape of `GET /api/v1/protected/users/me/ai-usage`: how much of each
 * metered AI quota the current actor has used in the current Argentina calendar
 * month, and when it renews.
 */

/**
 * Monthly balance of one metered AI quota for the current actor.
 *
 * Discriminated on `kind`: an unlimited quota has no limit nor remainder, so the
 * UI cannot render a fraction by mistake.
 */
export const AiQuotaBalanceSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('unlimited'),
        used: z.number().int().nonnegative()
    }),
    z.object({
        kind: z.literal('metered'),
        used: z.number().int().nonnegative(),
        limit: z.number().int().nonnegative(),
        /** `max(0, limit - used)`: never negative, even when `used > limit` (D-1 transition). */
        remaining: z.number().int().nonnegative()
    })
]);
export type AiQuotaBalance = z.infer<typeof AiQuotaBalanceSchema>;

/** Which side of the AI quotas the caller wants: the tourist's own or the owner's per vertical. */
export const AiUsageScopeSchema = z.enum(['tourist', 'owner']);
export type AiUsageScope = z.infer<typeof AiUsageScopeSchema>;

/** Query string of the ai-usage endpoint. */
export const AiUsageQuerySchema = z.object({ scope: AiUsageScopeSchema });
export type AiUsageQuery = z.infer<typeof AiUsageQuerySchema>;

/** The Argentina calendar month the balances refer to. */
export const AiUsagePeriodSchema = z.object({
    /** First instant of the Argentina calendar month (UTC ISO). */
    startsAt: z.string().datetime(),
    /** First instant of the NEXT Argentina calendar month (UTC ISO): when every AI quota renews. */
    resetsAt: z.string().datetime(),
    /** Always the market time zone (`MARKET_TIMEZONE` in `@repo/utils`). */
    timeZone: z.literal('America/Argentina/Buenos_Aires')
});
export type AiUsagePeriod = z.infer<typeof AiUsagePeriodSchema>;

/** Owner-side chat balance of one vertical. */
export const AiOwnerChatUsageSchema = z.object({
    vertical: z.enum(['accommodation', 'venue', 'experience']),
    limitKey: z.enum([
        LimitKeyEnum.MAX_AI_CHAT_PER_MONTH,
        LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH,
        LimitKeyEnum.MAX_AI_CHAT_EXPERIENCE_PER_MONTH
    ]),
    balance: AiQuotaBalanceSchema
});
export type AiOwnerChatUsage = z.infer<typeof AiOwnerChatUsageSchema>;

/** Response data of the ai-usage endpoint. */
export const AiUsageResponseSchema = z.object({
    period: AiUsagePeriodSchema,
    /** Present iff `scope = tourist`. */
    tourist: z.object({ chat: AiQuotaBalanceSchema, search: AiQuotaBalanceSchema }).optional(),
    /** Present iff `scope = owner`. Only verticals where the actor holds `ai_chat`. */
    owner: z.array(AiOwnerChatUsageSchema).optional()
});
export type AiUsageResponse = z.infer<typeof AiUsageResponseSchema>;
