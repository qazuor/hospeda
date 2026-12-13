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

const app = createRouter();

// GET /cost-report — staff pilot cost report
app.route('/', getWhatsAppCostReportRoute);

// Link review queue (HOS-2939), gated by WHATSAPP_LINK_REVIEW_MANAGE
app.route('/', listLinkReviewsRoute);
app.route('/', getLinkReviewRoute);
app.route('/', revokeLinkReviewRoute);
app.route('/', rejectLinkReviewRoute);

export { app as adminWhatsAppAssistantRoutes };
