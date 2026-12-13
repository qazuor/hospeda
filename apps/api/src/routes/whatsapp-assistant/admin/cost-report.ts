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
    PaginationQuerySchema,
    PermissionEnum,
    WhatsAppCostReportQuerySchema,
    WhatsAppCostReportResponseSchema
} from '@repo/schemas';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminRoute } from '../../../utils/route-factory';
import {
    buildWhatsAppCostReportSummary,
    loadWhatsAppCostReport
} from '../../../whatsapp/reporting/cost-report';
import { attachWhatsAppCostReportIdentities } from '../../../whatsapp/reporting/cost-report-identities';

/**
 * GET /api/v1/admin/whatsapp-assistant/cost-report
 * Cost per person of one month, paginated with `page` + `pageSize`, plus the
 * month-wide summary. It is a plain admin route (not the list factory) because
 * the response carries `summary` next to `items` and `pagination`.
 */
export const getWhatsAppCostReportRoute = createAdminRoute({
    method: 'get',
    path: '/cost-report',
    summary: 'WhatsApp assistant cost report',
    description:
        'Returns, per person for the Argentina calendar month `month` (YYYY-MM), the interactions answered, the LLM cost (micro-USD, from ai_usage), the delivered service messages and the person name and email (null for deleted users). ' +
        'Meta cost columns are null unless `metaMessagePriceMicroUsd` (price of one delivered message, micro-USD) is given; the price is not stored in the code. ' +
        '`summary` holds the month total of delivered service messages over the whole number (not just the page) and flags Meta cost as an upper bound, because Meta free service tier (per number) is not applied. ' +
        'Rows are ordered by interactions, then LLM cost. Requires AI_SETTINGS_MANAGE permission.',
    tags: ['WhatsApp Assistant'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestQuery: { ...PaginationQuerySchema.shape, ...WhatsAppCostReportQuerySchema.shape },
    responseSchema: WhatsAppCostReportResponseSchema,
    handler: async (_ctx, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query ?? {});
        const { month, metaMessagePriceMicroUsd } = WhatsAppCostReportQuerySchema.parse(
            query ?? {}
        );
        const [year, monthNumber] = month.split('-').map(Number);

        const { rows, totalDeliveredServiceMessages } = await loadWhatsAppCostReport({
            year: year as number,
            month: monthNumber as number,
            metaMessagePriceMicroUsd
        });

        const start = (page - 1) * pageSize;
        const items = await attachWhatsAppCostReportIdentities({
            rows: rows.slice(start, start + pageSize)
        });
        return {
            items,
            pagination: getPaginationResponse(rows.length, { page, pageSize }),
            summary: buildWhatsAppCostReportSummary({ month, totalDeliveredServiceMessages })
        };
    }
});
