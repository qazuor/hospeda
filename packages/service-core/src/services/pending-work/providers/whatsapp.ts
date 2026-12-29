import { whatsappLinkReviewRequestModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Pending WhatsApp reviews whose original target has not been revoked. */
export const whatsappPendingQueue: PendingQueueProvider = {
    key: 'whatsappLinkReviews',
    requiredPermissions: [PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE],
    read: () => whatsappLinkReviewRequestModel.summarizeActivePending()
};
