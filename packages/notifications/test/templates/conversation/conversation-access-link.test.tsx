/**
 * ConversationAccessLink Email Template Tests (HOS-2779)
 *
 * @module test/templates/conversation/conversation-access-link.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConversationAccessLink } from '../../../src/templates/conversation/conversation-access-link';

const props = {
    accommodationName: 'Hostería del Río',
    accessUrl: 'https://hospeda.com.ar/es/guest/messages/tok/',
    guestName: 'Laura Gómez',
    locale: 'es'
} as const;

describe('ConversationAccessLink', () => {
    it('links to the thread and names the accommodation', () => {
        const html = renderToStaticMarkup(ConversationAccessLink(props));

        expect(html).toContain('https://hospeda.com.ar/es/guest/messages/tok/');
        expect(html).toContain('Hostería del Río');
    });

    it('does not carry the verification copy', () => {
        const html = renderToStaticMarkup(ConversationAccessLink(props));

        expect(html).not.toContain('Verificá tu dirección');
        expect(html).not.toContain('el anfitrión no recibe tu mensaje');
        expect(html).not.toContain('Verificar mi email');
    });
});
