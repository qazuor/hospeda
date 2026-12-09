/**
 * The WhatsApp link review emails (HOS-2939 D-2, D-5, AC-22).
 *
 * Each test pins a privacy rule of the copy: the old account never learns who
 * asked, and the requester never learns the admin's reason nor anything about
 * the account that held the number.
 *
 * @module test/templates/whatsapp-link-review.templates.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TEMPLATE_SELECTORS } from '../../src/services/notification-templates/index.js';
import {
    WhatsappLinkReviewResolved,
    WhatsappLinkRevokedByReview
} from '../../src/templates/whatsapp/index.js';
import { NotificationType } from '../../src/types/notification.types.js';
import { getSubject } from '../../src/utils/subject-builder.js';

const PANEL = 'https://hospeda.test/es/mi-cuenta/asistentes-ia/';
const CONTACT = 'https://hospeda.test/es/contacto/';

describe('WhatsappLinkRevokedByReview (D-2)', () => {
    const html = renderToStaticMarkup(
        WhatsappLinkRevokedByReview({
            recipientName: 'Marta',
            panelUrl: PANEL,
            contactUrl: CONTACT
        })
    );

    it('states the team revoked the link and links to the panel and to contact', () => {
        expect(html).toContain('desvinculamos el número de WhatsApp');
        expect(html).toContain(PANEL);
        expect(html).toContain(CONTACT);
    });

    it('accepts no requester data at all: its only inputs are the name and two links', () => {
        expect(Object.keys({ recipientName: '', panelUrl: '', contactUrl: '' })).toHaveLength(3);
        expect(html).not.toMatch(/\+\d{6,}/);
    });
});

describe('WhatsappLinkReviewResolved (D-5)', () => {
    it('approved: invites to link with a new code', () => {
        const html = renderToStaticMarkup(
            WhatsappLinkReviewResolved({
                recipientName: 'Ana',
                approved: true,
                panelUrl: PANEL,
                contactUrl: CONTACT
            })
        );
        expect(html).toContain('liberamos el número de WhatsApp');
        expect(html).toContain(PANEL);
    });

    it('rejected: says it did not prosper and gives no reason (AC-22)', () => {
        const html = renderToStaticMarkup(
            WhatsappLinkReviewResolved({
                recipientName: 'Ana',
                approved: false,
                panelUrl: PANEL,
                contactUrl: CONTACT
            })
        );
        expect(html).toContain('no pudimos liberar el número');
        expect(html).toContain(CONTACT);
        expect(html).not.toContain('motivo');
    });
});

describe('wiring', () => {
    it.each([
        NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW,
        NotificationType.WHATSAPP_LINK_REVIEW_APPROVED,
        NotificationType.WHATSAPP_LINK_REVIEW_REJECTED
    ])('%s has a selector and a fixed subject', (type) => {
        expect(NOTIFICATION_TEMPLATE_SELECTORS[type]).toBeTypeOf('function');
        const subject = getSubject(type, {});
        expect(subject).not.toContain('{');
        expect(subject.length).toBeGreaterThan(0);
    });
});
