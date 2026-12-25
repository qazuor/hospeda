/**
 * Admin WhatsApp assistant routes (HOS-2185 T-050).
 * Every route is permission-gated; none depends on the assistant's flag.
 */
import { createRouter } from '../../../utils/create-app';
import { getWhatsAppCostReportRoute } from './cost-report';
import {
    getLinkReviewRoute,
    listLinkReviewsRoute,
    rejectLinkReviewRoute,
    revokeLinkReviewRoute
} from './link-reviews';
import { getWhatsAppSpendRoute } from './spend';

const app = createRouter();

// GET /cost-report — staff pilot cost report
app.route('/', getWhatsAppCostReportRoute);

// GET /spend — monthly Meta spend estimate and fired alerts (HOS-3020)
app.route('/', getWhatsAppSpendRoute);

// Link review queue (HOS-2939), gated by WHATSAPP_LINK_REVIEW_MANAGE
app.route('/', listLinkReviewsRoute);
app.route('/', getLinkReviewRoute);
app.route('/', revokeLinkReviewRoute);
app.route('/', rejectLinkReviewRoute);

export { app as adminWhatsAppAssistantRoutes };
