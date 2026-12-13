import { describe, expect, it } from 'vitest';
import {
    buildWhatsAppToolContext,
    WHATSAPP_TOOL_CLIENT_ID
} from '../../../src/whatsapp/agent/channel-context';

/** HOS-2185 T-031: the tool context every WhatsApp tool call runs with. */
describe('buildWhatsAppToolContext', () => {
    it('uses channel whatsapp, the reserved client id and the locale', () => {
        // Act
        const context = buildWhatsAppToolContext({ locale: 'en' });

        // Assert
        expect(context).toEqual({
            channel: 'whatsapp',
            clientId: WHATSAPP_TOOL_CLIENT_ID,
            locale: 'en'
        });
    });

    it('reserves a client id no OAuth client can have (not a URL)', () => {
        // Assert
        expect(WHATSAPP_TOOL_CLIENT_ID).toBe('channel:whatsapp');
        expect(() => new URL(WHATSAPP_TOOL_CLIENT_ID).protocol).not.toThrow();
        expect(new URL(WHATSAPP_TOOL_CLIENT_ID).protocol).not.toMatch(/^https?:$/);
    });
});
