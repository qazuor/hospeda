/**
 * ConversationAccessLink Email Template Tests (HOS-2779)
 *
 * @module test/templates/conversation/conversation-access-link.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConversationAccessLink } from '../../../src/templates/conversation/conversation-access-link';
import { buildConversationAccessLinkSubject } from '../../../src/templates/conversation/subjects';

const base = {
    accommodationName: 'Hostería del Río',
    accessUrl: 'https://hospeda.com.ar/es/guest/messages/tok/',
    guestName: 'Laura Gómez'
} as const;

describe('ConversationAccessLink', () => {
    it('links to the thread and names the accommodation', () => {
        const html = renderToStaticMarkup(ConversationAccessLink({ ...base, locale: 'es' }));

        expect(html).toContain('https://hospeda.com.ar/es/guest/messages/tok/');
        expect(html).toContain('Hostería del Río');
    });

    it('does not carry the verification copy', () => {
        const html = renderToStaticMarkup(ConversationAccessLink({ ...base, locale: 'es' }));

        expect(html).not.toContain('Verificá tu dirección');
        expect(html).not.toContain('el anfitrión no recibe tu mensaje');
        expect(html).not.toContain('Verificar mi email');
    });

    it.each([
        ['es', 'Ver mi conversación', 'Hola Laura Gómez,'],
        ['en', 'View my conversation', 'Hi Laura Gómez,'],
        ['pt', 'Ver minha conversa', 'Olá Laura Gómez,']
    ] as const)('renders in %s', (locale, button, greeting) => {
        const html = renderToStaticMarkup(ConversationAccessLink({ ...base, locale }));

        expect(html).toContain(button);
        expect(html).toContain(greeting);
    });

    it('does not leak Spanish copy into en and pt', () => {
        for (const locale of ['en', 'pt'] as const) {
            const html = renderToStaticMarkup(ConversationAccessLink({ ...base, locale }));
            expect(html).not.toContain('Ver mi conversación');
            expect(html).not.toContain('Pediste volver');
        }
    });

    it('localizes the subject', () => {
        expect(buildConversationAccessLinkSubject({ locale: 'es' })).toBe(
            'Tu enlace de acceso a la conversación — Hospeda'
        );
        expect(buildConversationAccessLinkSubject({ locale: 'en' })).toContain('conversation');
        expect(buildConversationAccessLinkSubject({ locale: 'pt' })).toContain('conversa');
    });
});
