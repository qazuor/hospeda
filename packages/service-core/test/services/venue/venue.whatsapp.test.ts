/**
 * Tests for the venue WhatsApp contact rules (HOS-2256 section 7.8).
 *
 * HOS-2709: the public payload NEVER carries the number (a number-free marker
 * only), whatever the stored visibility, and the signed-in read hands the
 * configured number to any account for a published venue and to nobody for an
 * unpublished or deleted one. Legacy `PUBLIC` writes are normalized away.
 */
import type { VenueModel } from '@repo/db';
import { VenueWhatsappVisibilityEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    getVenueWhatsappForViewer,
    readVenueWhatsappNumber,
    resolveDefaultWhatsappVisibility,
    resolveVenuePublicWhatsapp
} from '../../../src/services/venue/venue.whatsapp';

const NUMBER = '+54 9 343 1234567';

describe('readVenueWhatsappNumber', () => {
    it.each([
        [null, null],
        [undefined, null],
        ['x', null],
        [{}, null],
        [{ whatsapp: null }, null],
        [{ whatsapp: '   ' }, null],
        [{ whatsapp: 42 }, null],
        [{ whatsapp: `  ${NUMBER} ` }, NUMBER]
    ])('reads %j as %j', (contactInfo, expected) => {
        expect(readVenueWhatsappNumber({ contactInfo })).toBe(expected);
    });
});

describe('resolveVenuePublicWhatsapp', () => {
    const contactInfo = { whatsapp: NUMBER };

    it('emits the number-free marker whenever a number is configured', () => {
        const result = resolveVenuePublicWhatsapp({ contactInfo });

        expect(result).toEqual({ mode: 'LOGGED_IN_ONLY' });
        expect(JSON.stringify(result)).not.toContain('1234567');
    });

    it('publishes nothing without a usable number', () => {
        expect(resolveVenuePublicWhatsapp({ contactInfo: {} })).toBeUndefined();
        expect(resolveVenuePublicWhatsapp({ contactInfo: { whatsapp: '12' } })).toBeUndefined();
        expect(resolveVenuePublicWhatsapp({ contactInfo: null })).toBeUndefined();
    });
});

describe('getVenueWhatsappForViewer', () => {
    const modelWith = (row: unknown) =>
        ({ findOne: vi.fn().mockResolvedValue(row) }) as unknown as VenueModel;
    const published = {
        id: 'v',
        deletedAt: null,
        publicationStatus: 'PUBLISHED',
        contactInfo: { whatsapp: NUMBER },
        whatsappVisibility: 'LOGGED_IN_ONLY'
    };

    it.each([
        'LOGGED_IN_ONLY',
        'PUBLIC',
        null
    ])('returns the number of a published venue whatever the legacy stored choice (%s)', async (whatsappVisibility) => {
        const row = { ...published, whatsappVisibility };
        const result = await getVenueWhatsappForViewer(modelWith(row), { venueId: 'v' });
        expect(result).toEqual({ data: { number: NUMBER } });
    });

    it('returns a null number when the owner stores none', async () => {
        const row = { ...published, contactInfo: {} };
        const result = await getVenueWhatsappForViewer(modelWith(row), { venueId: 'v' });
        expect(result).toEqual({ data: { number: null } });
    });

    it.each([
        ['an unknown venue', null],
        ['a deleted venue', { ...published, deletedAt: new Date() }],
        ['a draft', { ...published, publicationStatus: 'DRAFT' }]
    ])('answers the same NOT_FOUND for %s', async (_name, row) => {
        const result = await getVenueWhatsappForViewer(modelWith(row), { venueId: 'v' });
        expect(result.error?.code).toBe('NOT_FOUND');
        expect(result.data).toBeUndefined();
    });
});

describe('resolveDefaultWhatsappVisibility (HOS-2709)', () => {
    const contactInfo = { whatsapp: NUMBER };
    const SIGNED_IN = { whatsappVisibility: VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY };

    it('defaults a number with no choice and nothing stored to LOGGED_IN_ONLY', () => {
        expect(
            resolveDefaultWhatsappVisibility({ contactInfo, requested: undefined, stored: null })
        ).toEqual(SIGNED_IN);
    });

    it('never stores PUBLIC: a legacy writer asking for it gets LOGGED_IN_ONLY', () => {
        expect(
            resolveDefaultWhatsappVisibility({
                contactInfo,
                requested: VenueWhatsappVisibilityEnum.PUBLIC,
                stored: null
            })
        ).toEqual(SIGNED_IN);
    });

    it('rewrites a stored legacy PUBLIC on any write that requests no value', () => {
        expect(
            resolveDefaultWhatsappVisibility({
                contactInfo: undefined,
                requested: undefined,
                stored: VenueWhatsappVisibilityEnum.PUBLIC
            })
        ).toEqual(SIGNED_IN);
    });

    it('leaves an explicit null and an existing LOGGED_IN_ONLY alone', () => {
        expect(
            resolveDefaultWhatsappVisibility({ contactInfo, requested: null, stored: null })
        ).toEqual({});
        expect(
            resolveDefaultWhatsappVisibility({
                contactInfo,
                requested: undefined,
                stored: VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY
            })
        ).toEqual({});
    });

    it('adds nothing when the write carries no number', () => {
        expect(
            resolveDefaultWhatsappVisibility({
                contactInfo: { mobilePhone: '1' },
                requested: undefined,
                stored: null
            })
        ).toEqual({});
        expect(
            resolveDefaultWhatsappVisibility({
                contactInfo: undefined,
                requested: undefined,
                stored: null
            })
        ).toEqual({});
    });
});
