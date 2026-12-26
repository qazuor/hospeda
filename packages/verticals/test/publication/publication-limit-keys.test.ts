/**
 * HOS-55: publication limit keys are named, not read by catalog position, so adding or
 * reordering catalog rows cannot change which key caps a vertical's listings.
 */
import { LIMIT_KEY_DEFINITIONS } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { PUBLICATION_LIMIT_KEYS, UNIT_LIMIT_KEY_BY_FAMILY } from '../../src/index.js';

const EXPECTED_PUBLICATION_KEYS = {
    accommodation: 'max_accommodations',
    venue: 'max_venues',
    experience: 'max_experiences'
};

describe('publication limit keys', () => {
    it('names the cap of each listing vertical', () => {
        expect(PUBLICATION_LIMIT_KEYS).toStrictEqual(EXPECTED_PUBLICATION_KEYS);
    });

    it('does not depend on the order of the catalog rows', async () => {
        vi.resetModules();
        vi.doMock('@repo/schemas', async (importOriginal) => ({
            ...(await importOriginal<typeof import('@repo/schemas')>()),
            LIMIT_KEY_DEFINITIONS: [...LIMIT_KEY_DEFINITIONS].reverse()
        }));
        try {
            const reordered = await import('../../src/publication/publication-types.js');
            expect(reordered.PUBLICATION_LIMIT_KEYS).toStrictEqual(EXPECTED_PUBLICATION_KEYS);
        } finally {
            vi.doUnmock('@repo/schemas');
            vi.resetModules();
        }
    });

    it('caps units of complexes and hotels only: a single accommodation has none', () => {
        expect(UNIT_LIMIT_KEY_BY_FAMILY).toStrictEqual({
            COMPLEX: 'max_complex_units',
            HOTEL: 'max_hotel_rooms'
        });
    });
});
