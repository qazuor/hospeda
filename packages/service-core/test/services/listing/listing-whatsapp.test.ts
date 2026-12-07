/**
 * Tests for the shared WhatsApp read policy of public listings (HOS-2709).
 */
import { describe, expect, it } from 'vitest';
import {
    readConfiguredWhatsappNumber,
    resolveListingWhatsappForViewer
} from '../../../src/services/listing/listing-whatsapp';

const NUMBER = '+54 9 343 1234567';
const published = {
    deletedAt: null,
    publicationStatus: 'PUBLISHED',
    contactInfo: { whatsapp: ` ${NUMBER} ` }
};

describe('readConfiguredWhatsappNumber', () => {
    it.each([
        [null, null],
        [{}, null],
        [{ whatsapp: '   ' }, null],
        [{ whatsapp: 12345 }, null],
        [{ whatsapp: '123456' }, null],
        [{ whatsapp: '1'.repeat(16) }, null],
        [{ whatsapp: ` ${NUMBER} ` }, NUMBER]
    ])('reads %j as %j', (contactInfo, expected) => {
        expect(readConfiguredWhatsappNumber({ contactInfo })).toBe(expected);
    });
});

describe('resolveListingWhatsappForViewer', () => {
    it('returns the trimmed number of a published listing, with no plan or role input', () => {
        expect(resolveListingWhatsappForViewer({ listing: published })).toEqual({
            found: true,
            number: NUMBER
        });
    });

    it('returns found with a null number when none is configured', () => {
        const listing = { ...published, contactInfo: { workEmail: 'a@b.co' } };
        expect(resolveListingWhatsappForViewer({ listing })).toEqual({
            found: true,
            number: null
        });
    });

    it.each([
        ['absent', null],
        ['deleted', { ...published, deletedAt: new Date() }],
        ['draft', { ...published, publicationStatus: 'DRAFT' }],
        ['archived', { ...published, publicationStatus: 'ARCHIVED' }]
    ])('answers not found for a %s listing and never a number', (_name, listing) => {
        expect(resolveListingWhatsappForViewer({ listing })).toEqual({ found: false });
    });
});
