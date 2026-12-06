/**
 * Admin WhatsApp assistant routes (HOS-2185 T-050).
 * Every route is permission-gated; none depends on the assistant's flag.
 */
import { createRouter } from '../../../utils/create-app';
import { getWhatsAppCostReportRoute } from './cost-report';

const app = createRouter();

// GET /cost-report — staff pilot cost report
app.route('/', getWhatsAppCostReportRoute);

export { app as adminWhatsAppAssistantRoutes };
