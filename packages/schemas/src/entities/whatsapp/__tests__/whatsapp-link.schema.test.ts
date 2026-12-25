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

const MONTH_END = '2027-01-01T03:00:00.000Z';

const USAGE = {
    count: 12,
    limit: 300,
    remaining: 288,
    period: { kind: 'calendar_month', endsAt: MONTH_END },
    terms: [
        {
            id: 'monthly',
            kind: 'monthly',
            limit: 300,
            used: 12,
            remaining: 288,
            windowEndsAt: MONTH_END,
            sources: [
                {
                    sourceKind: 'PLAN',
                    vertical: 'accommodation',
                    name: 'Alojamiento Premium',
                    limit: 300
                }
            ]
        }
    ]
} as const;

const NO_ACCESS_USAGE = {
    count: 0,
    limit: 0,
    remaining: 0,
    period: null,
    terms: []
} as const;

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
                usage: {
                    count: 3,
                    limit: 'unlimited',
                    remaining: 'unlimited',
                    period: null,
                    terms: [
                        {
                            ...USAGE.terms[0],
                            limit: 'unlimited',
                            used: 3,
                            remaining: 'unlimited',
                            sources: [{ ...USAGE.terms[0].sources[0], limit: 'unlimited' }]
                        }
                    ]
                }
            });
            expect(result.success).toBe(true);
        });

        it('accepts the no-access shape (0 of 0, add-on available)', () => {
            const result = WhatsAppLinkStatusResponseSchema.safeParse({
                ...base,
                hasAccess: false,
                addonAvailable: true,
                usage: NO_ACCESS_USAGE
            });
            expect(result.success).toBe(true);
        });

        it.each([
            ['a missing usage', undefined],
            ['a negative count', { ...USAGE, count: -1 }],
            ['a fractional count', { ...USAGE, count: 1.5 }],
            ['a negative limit', { ...USAGE, limit: -5 }],
            ['a limit string other than unlimited', { ...USAGE, limit: 'infinite' }],
            [
                'a missing remaining (required, HOS-2783 Q2)',
                { count: 12, limit: 300, period: USAGE.period, terms: USAGE.terms }
            ],
            [
                'a missing period (required, HOS-2783 Q2)',
                { count: 12, limit: 300, remaining: 288, terms: USAGE.terms }
            ],
            [
                'missing terms (required, HOS-2783 Q2)',
                { count: 12, limit: 300, remaining: 288, period: USAGE.period }
            ]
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

describe('assistantPhone (HOS-3236)', () => {
    const code = {
        code: 'HOS-K7PM-3QXD',
        expiresAt: '2026-12-05T20:15:00.000Z',
        waMeUrl: 'https://wa.me/5493435431234?text=HOS-K7PM-3QXD'
    };
    const status = {
        linked: true,
        phoneMasked: '+54 ••• 3456',
        linkedAt: '2026-12-05T18:00:00.000Z',
        hasAccess: true,
        addonAvailable: false,
        usage: USAGE
    };

    it.each([
        ['link-code', WhatsAppLinkCodeResponseSchema, code],
        ['link status', WhatsAppLinkStatusResponseSchema, status]
    ] as const)('keeps the formatted number on the %s response', (_label, schema, base) => {
        const result = schema.safeParse({ ...base, assistantPhone: '+54 9 343 543-1234' });
        expect(result.success).toBe(true);
        if (result.success) expect(result.data.assistantPhone).toBe('+54 9 343 543-1234');
    });

    it.each([
        ['link-code', WhatsAppLinkCodeResponseSchema, code],
        ['link status', WhatsAppLinkStatusResponseSchema, status]
    ] as const)('defaults a missing number to null on the %s response', (_label, schema, base) => {
        const result = schema.safeParse(base);
        expect(result.success).toBe(true);
        if (result.success) expect(result.data.assistantPhone).toBeNull();
    });

    it('rejects an empty number (null means "not configured")', () => {
        const result = WhatsAppLinkStatusResponseSchema.safeParse({
            ...status,
            assistantPhone: ''
        });
        expect(result.success).toBe(false);
    });
});
