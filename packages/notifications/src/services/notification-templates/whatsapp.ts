/**
 * Template selectors of the WhatsApp assistant notification types (HOS-2939).
 *
 * @module services/notification-templates/whatsapp
 */

import { WhatsappLinkReviewResolved, WhatsappLinkRevokedByReview } from '../../templates/index.js';
import type {
    WhatsappLinkReviewResolvedPayload,
    WhatsappLinkRevokedByReviewPayload
} from '../../types/notification.types.js';
import type { NotificationTemplateSelectors } from './types.js';

/** Selectors of the WhatsApp link review emails. */
export const WHATSAPP_NOTIFICATION_TEMPLATES: NotificationTemplateSelectors = {
    whatsapp_link_revoked_by_review: ({ payload }) => {
        const p = payload as WhatsappLinkRevokedByReviewPayload;
        return WhatsappLinkRevokedByReview({
            recipientName: p.recipientName,
            panelUrl: p.panelUrl,
            contactUrl: p.contactUrl
        });
    },
    whatsapp_link_review_approved: ({ payload }) => {
        const p = payload as WhatsappLinkReviewResolvedPayload;
        return WhatsappLinkReviewResolved({
            recipientName: p.recipientName,
            approved: true,
            panelUrl: p.panelUrl,
            contactUrl: p.contactUrl
        });
    },
    whatsapp_link_review_rejected: ({ payload }) => {
        const p = payload as WhatsappLinkReviewResolvedPayload;
        return WhatsappLinkReviewResolved({
            recipientName: p.recipientName,
            approved: false,
            panelUrl: p.panelUrl,
            contactUrl: p.contactUrl
        });
    }
};
