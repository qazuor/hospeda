/**
 * HOS-4054: a listing that a conversion joined to another one keeps its status and is deleted, and
 * the capture does not carry the deletion. Its address says it.
 */
import { describe, expect, it } from 'vitest';
import { createListingTranslator } from '../../../../src/services/integration';
import { expectContractValid, fact, fakeReadPort } from './translator-test-kit';

const LISTING_ID = '7b2e9f40-1c3d-4e5f-9a6b-2c4d6e8f0a1b';
const OTHER_ID = 'b4f2d3e5-6c7a-4b8f-9d0e-1f2a3b4c5d6e';
const DESTINATION_ID = 'c5a3e4f6-7d8b-4c9a-8e1f-2a3b4c5d6e7f';
const ROW = {
    id: LISTING_ID,
    name: 'Cabañas del Río',
    slug: 'cabanas-del-rio',
    contact_info: { workEmail: 'reservas@cabanas.example.com' },
    destination_id: DESTINATION_ID,
    owner_id: 'a3e1c2d4-5b6f-4a7e-8c9d-0e1f2a3b4c5d',
    publication_status: 'DRAFT'
};
const READ_OPTIONS = {
    destinations: { [DESTINATION_ID]: { name: 'Colón', city: 'Colón' } }
} as const;
const accommodations = createListingTranslator({ vertical: 'accommodation' });

describe('the address of an accommodation', () => {
    it('an accommodation joined to another one is ARCHIVED, with no page (HOS-4054)', async () => {
        const old = { ...ROW, publication_status: 'PUBLISHED' };
        const drafts = await accommodations({
            fact: fact({
                tableName: 'accommodations',
                rowId: LISTING_ID,
                op: 'UPDATE',
                old,
                next: { ...old, slug: `merged-${LISTING_ID}` }
            }),
            read: fakeReadPort(READ_OPTIONS)
        });

        expect(drafts.map((draft) => expectContractValid(draft))).toMatchObject([
            {
                type: 'listing.status_changed',
                data: { status: 'ARCHIVED', previousStatus: 'PUBLISHED', publicUrl: null }
            },
            { type: 'listing.updated', data: { status: 'ARCHIVED', publicUrl: null } }
        ]);
    });

    it.each([
        ['another id', `merged-${OTHER_ID}`],
        ['a name that starts alike', 'merged-cabins']
    ])('an address with %s says nothing about the status', async (_name, slug) => {
        const [draft] = await accommodations({
            fact: fact({
                tableName: 'accommodations',
                rowId: LISTING_ID,
                op: 'INSERT',
                next: { ...ROW, slug, publication_status: 'PUBLISHED' }
            }),
            read: fakeReadPort(READ_OPTIONS)
        });

        expect(draft?.data).toMatchObject({ status: 'PUBLISHED', slug });
    });
});
