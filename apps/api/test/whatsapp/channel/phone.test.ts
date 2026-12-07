import { describe, expect, it } from 'vitest';
import {
    allowListRecipientVariants,
    InvalidWhatsAppPhoneError,
    normalizeWhatsAppPhone,
    toGraphRecipient
} from '../../../src/whatsapp/channel/phone.js';

/**
 * Unit tests for WhatsApp phone normalization (HOS-2185 T-019). Argentine
 * mobiles must collapse to one canonical E.164 form, `+549<area><number>`,
 * whatever way the owner typed them or Meta reported them.
 */

describe('normalizeWhatsAppPhone', () => {
    it.each([
        ['wa_id style: 549 + area + number', '5491123456789', '+5491123456789'],
        ['54 + area + 15 + number, no 9', '54111523456789', '+5491123456789'],
        ['owner style with spaces and dash', '+54 9 11 2345-6789', '+5491123456789'],
        ['national with trunk 0 and 15', '011 15 2345 6789', '+5491123456789'],
        ['bare 10-digit national number', '1123456789', '+5491123456789'],
        ['00 international prefix', '0054 9 11 2345 6789', '+5491123456789'],
        ['interior 4-digit area (Concepción del Uruguay)', '+54 9 3442 123456', '+5493442123456'],
        ['interior 4-digit area with 15', '54 3442 15 123456', '+5493442123456'],
        ['interior national with 0 and 15', '03442 15-123456', '+5493442123456'],
        ['3-digit area (Rosario)', '+54 9 341 123 4567', '+5493411234567'],
        ['3-digit area national with 15', '0341 15 1234567', '+5493411234567']
    ])('normalizes %s', (_label, raw, expected) => {
        // Act
        const result = normalizeWhatsAppPhone({ raw });

        // Assert
        expect(result).toEqual({ e164: expected });
    });

    it('passes a non-Argentine number through as +<digits>', () => {
        // Act
        const result = normalizeWhatsAppPhone({ raw: '+598 99 123 456' });

        // Assert
        expect(result).toEqual({ e164: '+59899123456' });
    });

    it.each([
        '5491123456789',
        '0341 15 1234567',
        '+598 99 123 456',
        '54 3442 15 123456'
    ])('is idempotent for %s', (raw) => {
        // Arrange
        const once = normalizeWhatsAppPhone({ raw });

        // Act
        const twice = normalizeWhatsAppPhone({ raw: once.e164 });

        // Assert
        expect(twice).toEqual(once);
    });

    it.each([
        '',
        'abc',
        '123',
        '54 11 1234',
        '+54 9 11 2345 678901'
    ])('rejects %j with a typed error', (raw) => {
        // Act
        const run = () => normalizeWhatsAppPhone({ raw });

        // Assert
        expect(run).toThrow(InvalidWhatsAppPhoneError);
    });
});

describe('toGraphRecipient', () => {
    it('sends the canonical number without the plus sign', () => {
        // Act
        const recipient = toGraphRecipient({ e164: '+5491123456789' });

        // Assert
        expect(recipient).toBe('5491123456789');
    });
});

describe('allowListRecipientVariants', () => {
    it('inserts 15 after a 2, 3 and 4 digit area code for an Argentine mobile', () => {
        // Act
        const variants = allowListRecipientVariants({ recipient: '5493442453797' });

        // Assert
        expect(variants).toEqual(['54341542453797', '54344152453797', '54344215453797']);
    });

    it('returns no variant for a non-Argentine recipient', () => {
        // Act
        const variants = allowListRecipientVariants({ recipient: '59899123456' });

        // Assert
        expect(variants).toEqual([]);
    });

    it('returns no variant for an Argentine number without the mobile 9 or with the wrong length', () => {
        // Act
        const withoutNine = allowListRecipientVariants({ recipient: '543442453797' });
        const tooShort = allowListRecipientVariants({ recipient: '549344245379' });

        // Assert
        expect(withoutNine).toEqual([]);
        expect(tooShort).toEqual([]);
    });
});
