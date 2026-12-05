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

const USAGE = { count: 12, limit: 300 } as const;

describe('WhatsAppLinkStatusResponseSchema', () => {
    it('parses a linked status', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            linked: true,
            phoneMasked: '+54 ••• 3456',
            linkedAt: '2026-12-05T18:00:00.000Z',
            hasAccess: true,
            addonAvailable: false,
            usage: USAGE
        });
        expect(result.success).toBe(true);
    });

    it('parses an unlinked status with null fields', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            linked: false,
            phoneMasked: null,
            linkedAt: null,
            hasAccess: true,
            addonAvailable: false,
            usage: USAGE
        });
        expect(result.success).toBe(true);
    });

    it('requires the linked flag', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            phoneMasked: null,
            linkedAt: null,
            hasAccess: true,
            addonAvailable: false,
            usage: USAGE
        });
        expect(result.success).toBe(false);
    });

    describe('usage this month (T-049)', () => {
        const base = {
            linked: false,
            phoneMasked: null,
            linkedAt: null,
            hasAccess: true,
            addonAvailable: false
        };

        it('accepts the unlimited limit', () => {
            const result = WhatsAppLinkStatusResponseSchema.safeParse({
                ...base,
                usage: { count: 3, limit: 'unlimited' }
            });
            expect(result.success).toBe(true);
        });

        it('accepts the no-access shape (0 of 0, add-on available)', () => {
            const result = WhatsAppLinkStatusResponseSchema.safeParse({
                ...base,
                hasAccess: false,
                addonAvailable: true,
                usage: { count: 0, limit: 0 }
            });
            expect(result.success).toBe(true);
        });

        it.each([
            ['a missing usage', undefined],
            ['a negative count', { count: -1, limit: 300 }],
            ['a fractional count', { count: 1.5, limit: 300 }],
            ['a negative limit', { count: 0, limit: -5 }],
            ['a limit string other than unlimited', { count: 0, limit: 'infinite' }]
        ])('rejects %s', (_label, usage) => {
            const result = WhatsAppLinkStatusResponseSchema.safeParse({ ...base, usage });
            expect(result.success).toBe(false);
        });

        it('requires hasAccess and addonAvailable', () => {
            const result = WhatsAppLinkStatusResponseSchema.safeParse({
                linked: false,
                phoneMasked: null,
                linkedAt: null,
                usage: USAGE
            });
            expect(result.success).toBe(false);
        });
    });
});
