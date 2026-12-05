/**
 * GET /api/v1/admin/whatsapp-assistant/cost-report
 *
 * Staff pilot cost report (HOS-2185 T-050, spec 6.7, G-6): per person for one
 * Argentina calendar month, the interactions, the LLM cost and the delivered
 * service messages Meta charges for. Gated by `AI_SETTINGS_MANAGE`, the
 * permission that already covers the AI usage reports, so no new permission
 * exists. It is not switched off with the assistant's flag: staff read it
 * during the pilot and after it.
 *
 * @route GET /api/v1/admin/whatsapp-assistant/cost-report
 * @module routes/whatsapp-assistant/admin/cost-report
 */
import {
    PermissionEnum,
    WhatsAppCostReportQuerySchema,
    WhatsAppCostReportRowSchema
} from '@repo/schemas';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';
import { loadWhatsAppCostReport } from '../../../whatsapp/reporting/cost-report';

/**
 * GET /api/v1/admin/whatsapp-assistant/cost-report
 * Cost per person of one month, paginated with `page` + `pageSize`.
 */
export const getWhatsAppCostReportRoute = createAdminListRoute({
    method: 'get',
    path: '/cost-report',
    summary: 'WhatsApp assistant cost report',
    description:
        'Returns, per person for the Argentina calendar month `month` (YYYY-MM), the interactions answered, the LLM cost (micro-USD, from ai_usage) and the delivered service messages. ' +
        'Meta cost columns are null unless `metaMessagePriceMicroUsd` (price of one delivered message, micro-USD) is given; the price is not stored in the code. ' +
        'Rows are ordered by interactions, then LLM cost. Requires AI_SETTINGS_MANAGE permission.',
    tags: ['WhatsApp Assistant'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestQuery: WhatsAppCostReportQuerySchema.shape,
    responseSchema: WhatsAppCostReportRowSchema,
    handler: async (_ctx, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query ?? {});
        const { month, metaMessagePriceMicroUsd } = WhatsAppCostReportQuerySchema.parse(
            query ?? {}
        );
        const [year, monthNumber] = month.split('-').map(Number);

        const rows = await loadWhatsAppCostReport({
            year: year as number,
            month: monthNumber as number,
            metaMessagePriceMicroUsd
        });

        const start = (page - 1) * pageSize;
        return {
            items: rows.slice(start, start + pageSize),
            pagination: getPaginationResponse(rows.length, { page, pageSize })
        };
    }
});
