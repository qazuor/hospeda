import { describe, expect, it } from 'vitest';
import { UNLIMITED_LIMIT_VALUE } from '../../../src/catalog/unlimited-limit.js';
import {
    COMMERCIAL_PROPOSAL_INTERNAL_LINE_FIELDS,
    CommercialProposalContentSchema,
    CommercialProposalLineSchema,
    CommercialProposalRecipientReadSchema,
    CommercialProposalRecipientWriteSchema
} from '../../../src/entities/commercial-proposal/index.js';

const ID = '11111111-1111-4111-8111-111111111111';

const complement = {
    addonId: ID,
    addonVersionId: ID,
    slug: 'extra-photos',
    name: 'Extra photos',
    quantity: 1
};

const line = {
    vertical: 'accommodation',
    planId: ID,
    planVersionId: ID,
    planName: 'Pro',
    adjusted: false,
    entitlements: [{ key: 'some_key', label: 'Something', quota: null }],
    limits: [{ key: 'some_limit', label: 'Photos', value: UNLIMITED_LIMIT_VALUE }],
    complements: [complement]
};

const content = { schemaVersion: 1, lines: [line], items: ['Onboarding call'] };

const recipient = { recipientName: 'Ana', recipientEmail: 'Ana@Example.COM' };

const parses = (value: unknown) => CommercialProposalContentSchema.safeParse(value).success;

describe('CommercialProposalContentSchema (HOS-3267)', () => {
    it('keeps the full resulting lists and the internal adjusted flag (AC-1.4)', () => {
        const parsed = CommercialProposalContentSchema.parse({
            ...content,
            lines: [{ ...line, adjusted: true }]
        });

        expect(parsed.lines[0]?.adjusted).toBe(true);
        expect(parsed.lines[0]?.entitlements).toHaveLength(1);
        expect(parsed.lines[0]?.limits).toHaveLength(1);
    });

    it.each([
        ['an adjusted snapshot', { adjusted: true, quota: 7, value: 40 }],
        ['a restored-base snapshot', { adjusted: false, quota: 3, value: 10 }],
        ['an unlimited limit', { adjusted: true, quota: 0, value: UNLIMITED_LIMIT_VALUE }]
    ])('keeps every quota and limit value of %s (AC-1.4)', (_case, { adjusted, quota, value }) => {
        const entitlements = [
            { key: 'counted', label: 'Counted', quota },
            { key: 'unmetered', label: 'Unmetered', quota: null }
        ];
        const limits = [{ key: 'some_limit', label: 'Photos', value }];

        const parsed = CommercialProposalContentSchema.parse({
            ...content,
            lines: [{ ...line, adjusted, entitlements, limits }]
        });

        expect(parsed.lines[0]?.adjusted).toBe(adjusted);
        expect(parsed.lines[0]?.entitlements).toEqual(entitlements);
        expect(parsed.lines[0]?.limits).toEqual(limits);
    });

    it('marks planName and adjusted as internal line fields (AC-2.8)', () => {
        expect([...COMMERCIAL_PROPOSAL_INTERNAL_LINE_FIELDS]).toEqual(['planName', 'adjusted']);
        for (const field of COMMERCIAL_PROPOSAL_INTERNAL_LINE_FIELDS) {
            expect(Object.keys(CommercialProposalLineSchema.shape)).toContain(field);
        }
    });

    it.each([
        ['0 lines', { lines: [] }, false],
        ['5 lines', { lines: Array(5).fill(line) }, true],
        ['6 lines', { lines: Array(6).fill(line) }, false],
        ['20 items', { items: Array(20).fill('x') }, true],
        ['21 items', { items: Array(21).fill('x') }, false],
        ['a 300 character item', { items: ['x'.repeat(300)] }, true],
        ['a 301 character item', { items: ['x'.repeat(301)] }, false],
        ['an empty item', { items: ['   '] }, false],
        ['a line break in an item', { items: ['a\nb'] }, true],
        ['a control character in an item', { items: ['a\u0000b'] }, false],
        ['a leading tab in an item', { items: ['\ta'] }, false],
        ['a trailing carriage return in an item', { items: ['a\r'] }, false],
        ['surrounding line breaks in an item', { items: ['\na\n'] }, true],
        ['another schema version', { schemaVersion: 2 }, false],
        ['an extra key', { price: 100 }, false]
    ])('validates %s', (_case, override, expected) => {
        expect(parses({ ...content, ...override })).toBe(expected);
    });

    it.each([
        ['20 complements', { complements: Array(20).fill(complement) }, true],
        ['21 complements', { complements: Array(21).fill(complement) }, false],
        ['quantity 0', { complements: [{ ...complement, quantity: 0 }] }, false],
        ['a negative limit', { limits: [{ key: 'k', label: 'l', value: -1 }] }, false],
        ['a fractional quota', { entitlements: [{ key: 'k', label: 'l', quota: 1.5 }] }, false],
        ['an unknown vertical', { vertical: 'addon' }, false],
        ['a plan price on the line (P5)', { priceMinor: 1 }, false],
        ['a price on a complement (P5)', { complements: [{ ...complement, price: 1 }] }, false]
    ])('validates a line with %s', (_case, override, expected) => {
        expect(parses({ ...content, lines: [{ ...line, ...override }] })).toBe(expected);
    });
});

describe('recipient schemas (HOS-3267)', () => {
    const writes = (value: unknown) =>
        CommercialProposalRecipientWriteSchema.safeParse(value).success;

    it('lowercases and trims the email on write', () => {
        const parsed = CommercialProposalRecipientWriteSchema.parse({
            ...recipient,
            recipientEmail: '  Ana@Example.COM '
        });

        expect(parsed.recipientEmail).toBe('ana@example.com');
    });

    it.each([
        ['a 120 character name', { recipientName: 'a'.repeat(120) }, true],
        ['a 121 character name', { recipientName: 'a'.repeat(121) }, false],
        ['an empty name', { recipientName: ' ' }, false],
        ['an empty email', { recipientEmail: '' }, false],
        ['an invalid email', { recipientEmail: 'ana' }, false],
        ['a 255 character email', { recipientEmail: `${'a'.repeat(243)}@example.com` }, false],
        ['a 160 character company', { recipientCompany: 'c'.repeat(160) }, true],
        ['a 161 character company', { recipientCompany: 'c'.repeat(161) }, false],
        ['a control character in the name', { recipientName: 'a\u0007b' }, false],
        ['an extra key', { phone: '1' }, false],
        ['a leading tab in the name', { recipientName: '\tAna' }, false],
        ['a trailing carriage return in the name', { recipientName: 'Ana\r' }, false],
        ['a line break inside the name', { recipientName: 'Ana\nBcc' }, false],
        ['a trailing line break in the name', { recipientName: 'Ana\n' }, false],
        ['a line separator in the name', { recipientName: 'Ana\u2028Bcc' }, false],
        ['a line break inside the company', { recipientCompany: 'A\nB' }, false],
        ['a leading line break in the company', { recipientCompany: '\nA' }, false],
        ['surrounding spaces', { recipientName: ' Ana ', recipientCompany: ' Co ' }, true]
    ])('validates %s on write', (_case, override, expected) => {
        expect(writes({ ...recipient, ...override })).toBe(expected);
    });

    it('reads an erased recipient, with empty name and email', () => {
        const erased = { recipientName: '', recipientEmail: '', recipientCompany: null };

        expect(CommercialProposalRecipientReadSchema.safeParse(erased).success).toBe(true);
        expect(writes(erased)).toBe(false);
    });
});
