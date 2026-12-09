/**
 * Catalog entries of the WhatsApp assistant notifications
 * (`services/notification-templates/whatsapp.ts`, HOS-2939).
 *
 * @module catalog/entries/notification-whatsapp
 */

import {
    NotificationType,
    type WhatsappLinkReviewResolvedPayload,
    type WhatsappLinkRevokedByReviewPayload
} from '../../types/notification.types.js';
import { defineNotificationEntry } from '../define-entry.js';
import { SAMPLE_RECIPIENT, SAMPLE_SITE_URL } from '../sample-data.js';
import type { EmailCatalogEntry } from '../types.js';

const SAMPLE_PANEL_URL = `${SAMPLE_SITE_URL}/es/mi-cuenta/asistentes-ia/`;
const SAMPLE_CONTACT_URL = `${SAMPLE_SITE_URL}/es/contacto/`;

/** The WhatsApp link review notifications. */
export const NOTIFICATION_WHATSAPP_ENTRIES: readonly EmailCatalogEntry[] = [
    defineNotificationEntry<WhatsappLinkRevokedByReviewPayload>({
        type: NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW,
        name: 'WhatsApp desvinculado por revisión',
        domain: 'ai',
        audience: 'user',
        scenarios: [
            {
                id: 'default',
                label: 'Vínculo revocado',
                input: {
                    ...SAMPLE_RECIPIENT,
                    type: NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW,
                    panelUrl: SAMPLE_PANEL_URL,
                    contactUrl: SAMPLE_CONTACT_URL
                }
            }
        ]
    }),
    defineNotificationEntry<WhatsappLinkReviewResolvedPayload>({
        type: NotificationType.WHATSAPP_LINK_REVIEW_APPROVED,
        name: 'Pedido de revisión de WhatsApp aprobado',
        domain: 'ai',
        audience: 'user',
        scenarios: [
            {
                id: 'default',
                label: 'Número liberado',
                input: {
                    ...SAMPLE_RECIPIENT,
                    type: NotificationType.WHATSAPP_LINK_REVIEW_APPROVED,
                    panelUrl: SAMPLE_PANEL_URL,
                    contactUrl: SAMPLE_CONTACT_URL
                }
            }
        ]
    }),
    defineNotificationEntry<WhatsappLinkReviewResolvedPayload>({
        type: NotificationType.WHATSAPP_LINK_REVIEW_REJECTED,
        name: 'Pedido de revisión de WhatsApp rechazado',
        domain: 'ai',
        audience: 'user',
        scenarios: [
            {
                id: 'default',
                label: 'Pedido rechazado',
                input: {
                    ...SAMPLE_RECIPIENT,
                    type: NotificationType.WHATSAPP_LINK_REVIEW_REJECTED,
                    panelUrl: SAMPLE_PANEL_URL,
                    contactUrl: SAMPLE_CONTACT_URL
                }
            }
        ]
    })
];
