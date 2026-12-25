/**
 * GET /api/v1/admin/whatsapp-assistant/spend
 *
 * Estimated Meta spend of the current Argentina month, the configured thresholds
 * and the alerts fired (HOS-3020). Gated by `AI_SETTINGS_MANAGE`, like the cost
 * report it sits next to. Not switched off with the assistant's flag: Meta can
 * charge the number either way.
 *
 * @route GET /api/v1/admin/whatsapp-assistant/spend
 * @module routes/whatsapp-assistant/admin/spend
 */
import { PermissionEnum, WhatsAppSpendStatusSchema } from '@repo/schemas';
import { ServiceError, WhatsAppSpendService } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';
import { currentSpendMonth } from '../../../whatsapp/spend/spend-month';

/** Lazy singleton: reading is stateless. */
let serviceInstance: WhatsAppSpendService | null = null;
function spendService(): WhatsAppSpendService {
    serviceInstance ??= new WhatsAppSpendService({ logger: apiLogger });
    return serviceInstance;
}

/** GET /api/v1/admin/whatsapp-assistant/spend */
export const getWhatsAppSpendRoute = createAdminRoute({
    method: 'get',
    path: '/spend',
    summary: 'WhatsApp monthly Meta spend',
    description:
        'Returns the estimated Meta spend of the current Argentina calendar month (billable delivered messages times the price loaded per category, micro-USD), the thresholds and the alerts fired. Requires AI_SETTINGS_MANAGE permission.',
    tags: ['WhatsApp Assistant'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    responseSchema: WhatsAppSpendStatusSchema,
    handler: async (ctx) => {
        const result = await spendService().getStatus({
            actor: getActorFromContext(ctx),
            period: currentSpendMonth({ now: new Date() })
        });
        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }
        return result.data;
    }
});
