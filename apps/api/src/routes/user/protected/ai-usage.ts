import { AiUsageQuerySchema, AiUsageResponseSchema } from '@repo/schemas';
import { readAiQuotaBalances } from '../../../services/ai-quota-balance';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

/**
 * GET /api/v1/protected/users/me/ai-usage?scope=tourist|owner
 *
 * The session user's monthly AI quota balances for the current Argentina
 * calendar month (HOS-2674). `scope=tourist` returns the unified chat balance
 * and the AI search balance; `scope=owner` returns one chat balance per
 * vertical where the user holds `ai_chat`.
 *
 * Counts and limits come from the same functions the quota gates use, so the
 * counter agrees with the gate. It reads only the actor's own data, so no
 * `PermissionEnum` applies; a guest actor is refused by the factory with 401.
 */
export const protectedGetMyAiUsageRoute = createProtectedRoute({
    method: 'get',
    path: '/me/ai-usage',
    summary: 'Get own AI quota balances',
    description:
        'Reads the monthly AI chat and AI search balances (used, limit, remaining) of the ' +
        'authenticated user for the current Argentina calendar month, and when they renew.',
    tags: ['Users'],
    emailUnverifiedOperation: 'READ_OWN',
    requestQuery: AiUsageQuerySchema.shape,
    responseSchema: AiUsageResponseSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const scope = AiUsageQuerySchema.parse(query).scope;
        // Per-actor body: a cached balance is a wrong balance, so never store it.
        ctx.header('Cache-Control', 'private, no-store');
        return readAiQuotaBalances({ userId: actor.id, scope, now: new Date() });
    }
});
