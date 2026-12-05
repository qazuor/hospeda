import { describe, expect, it } from 'vitest';
import {
    WhatsAppLinkCodeResponseSchema,
    WhatsAppLinkStatusResponseSchema
} from '../whatsapp-link.schema.js';

/** Tests for the WhatsApp linking response schemas (HOS-2185 T-030). */

describe('WhatsAppLinkCodeResponseSchema', () => {
    it('parses a code with its expiry and wa.me link', () => {
        // Act
        const result = WhatsAppLinkCodeResponseSchema.safeParse({
            code: 'HOS-K7PM-3QXD',
            expiresAt: '2026-12-05T20:15:00.000Z',
            waMeUrl: 'https://wa.me/5493442000000?text=HOS-K7PM-3QXD'
        });

        // Assert
        expect(result.success).toBe(true);
        if (result.success) expect(result.data.expiresAt).toBeInstanceOf(Date);
    });

    it('accepts a null waMeUrl (display number not configured)', () => {
        const result = WhatsAppLinkCodeResponseSchema.safeParse({
            code: 'HOS-K7PM-3QXD',
            expiresAt: new Date(),
            waMeUrl: null
        });
        expect(result.success).toBe(true);
    });

    it('rejects a malformed code', () => {
        const result = WhatsAppLinkCodeResponseSchema.safeParse({
            code: '123456',
            expiresAt: new Date(),
            waMeUrl: null
        });
        expect(result.success).toBe(false);
    });
});

describe('WhatsAppLinkStatusResponseSchema', () => {
    it('parses a linked status', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            linked: true,
            phoneMasked: '+54 ••• 3456',
            linkedAt: '2026-12-05T18:00:00.000Z'
        });
        expect(result.success).toBe(true);
    });

    it('parses an unlinked status with null fields', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            linked: false,
            phoneMasked: null,
            linkedAt: null
        });
        expect(result.success).toBe(true);
    });

    it('requires the linked flag', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            phoneMasked: null,
            linkedAt: null
        });
        expect(result.success).toBe(false);
    });
});
