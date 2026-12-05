/**
 * Protected WhatsApp assistant routes (HOS-2185 T-030).
 * All routes require authentication and act on the caller's own link. Each one
 * answers 404 while `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off.
 */
import { createRouter } from '../../../utils/create-app';
import { issueWhatsAppLinkCodeRoute } from './link-code';
import { getWhatsAppLinkStatusRoute } from './link-status';
import { unlinkWhatsAppRoute } from './unlink';

const app = createRouter();

// POST /link-code — issue a single-use code
app.route('/', issueWhatsAppLinkCodeRoute);

// GET /link — link status
app.route('/', getWhatsAppLinkStatusRoute);

// DELETE /link — unlink
app.route('/', unlinkWhatsAppRoute);

export { app as protectedWhatsAppAssistantRoutes };
