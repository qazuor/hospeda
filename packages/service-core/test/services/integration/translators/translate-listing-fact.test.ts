/**
 * HOS-2780 AC-6 (listing and partner rows of the 7.3 table), spec 8.6 and AC-22:
 * listing facts become `listing.created`, `listing.updated` and
 * `listing.status_changed`; partners map to listings; a closed owner's contact
 * fields are dropped.
 */
import { describe, expect, it } from 'vitest';
import {
    createListingTranslator,
    partnerContractStatus,
    translatePartnerFact
} from '../../../../src/services/integration';
import { listingContact } from '../../../../src/services/integration/translators/listing-drafts';
import {
    CAPTURED_AT,
    expectContractValid,
    FACT_ID,
    fact,
    fakeReadPort,
    TXID
} from './translator-test-kit';

const LISTING_ID = '7b2e9f40-1c3d-4e5f-9a6b-2c4d6e8f0a1b';
const OWNER_ID = 'a3e1c2d4-5b6f-4a7e-8c9d-0e1f2a3b4c5d';
const OTHER_OWNER_ID = 'b4f2d3e5-6c7a-4b8f-9d0e-1f2a3b4c5d6e';
const DESTINATION_ID = 'c5a3e4f6-7d8b-4c9a-8e1f-2a3b4c5d6e7f';
const PARTNER_ID = 'c41d8e2a-6f3b-4c7d-8e9f-1a2b3c4d5e6f';

const ROW = {
    id: LISTING_ID,
    name: 'Cabañas del Río',
    slug: 'cabanas-del-rio',
    contact_info: {
        workEmail: 'reservas@cabanas.example.com',
        personalEmail: 'dueno@example.com',
        mobilePhone: '+5493447444555',
        workPhone: '+5493447400000',
        whatsapp: '+5493447444555'
    },
    location: { street: 'Costanera', number: '100' },
    destination_id: DESTINATION_ID,
    owner_id: OWNER_ID,
    publication_status: 'DRAFT'
};

const READ_OPTIONS = {
    destinations: { [DESTINATION_ID]: { name: 'Colón', city: 'Colón' } }
} as const;

const BASE_DATA = {
    listingId: LISTING_ID,
    vertical: 'accommodation',
    ownerUserId: OWNER_ID,
    name: 'Cabañas del Río',
    slug: 'cabanas-del-rio',
    publicUrl: null,
    city: 'Colón',
    destinationName: 'Colón',
    email: 'reservas@cabanas.example.com',
    phone: '+5493447444555',
    whatsapp: '+5493447444555',
    status: 'DRAFT',
    previousStatus: null
};

const accommodations = createListingTranslator({ vertical: 'accommodation' });

describe('createListingTranslator', () => {
    it('INSERT → listing.created with place, contact and no public URL while DRAFT', async () => {
        // Arrange
        const input = fact({
            tableName: 'accommodations',
            rowId: LISTING_ID,
            op: 'INSERT',
            next: ROW
        });

        // Act
        const drafts = await accommodations({
            fact: input,
            laterFacts: [],
            read: fakeReadPort(READ_OPTIONS)
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'listing.created',
            occurredAt: CAPTURED_AT,
            subject: { userId: OWNER_ID, vertical: 'accommodation' },
            naturalKey: `listing.created:accommodation:${LISTING_ID}`,
            data: BASE_DATA
        });
    });

    it('publication_status change → listing.status_changed with previousStatus and URL', async () => {
        // Arrange
        const next = { ...ROW, publication_status: 'PUBLISHED' };
        const input = fact({
            tableName: 'accommodations',
            rowId: LISTING_ID,
            op: 'UPDATE',
            old: ROW,
            next
        });

        // Act
        const drafts = await accommodations({
            fact: input,
            laterFacts: [],
            read: fakeReadPort(READ_OPTIONS)
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'listing.status_changed',
            occurredAt: CAPTURED_AT,
            subject: { userId: OWNER_ID, vertical: 'accommodation' },
            naturalKey: `listing.status_changed:accommodation:${LISTING_ID}:DRAFT:PUBLISHED:${TXID}:${FACT_ID}`,
            data: {
                ...BASE_DATA,
                status: 'PUBLISHED',
                previousStatus: 'DRAFT',
                publicUrl: 'https://hospeda.com.ar/es/accommodation/cabanas-del-rio/'
            }
        });
    });

    it.each([
        ['name', { name: 'Cabañas del Río Uruguay' }],
        ['slug', { slug: 'cabanas-rio' }],
        ['destination', { destination_id: 'd6b4f5a7-8e9c-4dab-9f2a-3b4c5d6e7f80' }],
        ['contact', { contact_info: { ...ROW.contact_info, whatsapp: '+5493447999999' } }],
        ['owner', { owner_id: OTHER_OWNER_ID }]
    ])('a %s change → listing.updated', async (_label, change) => {
        // Arrange
        const next = { ...ROW, ...change };
        const input = fact({
            tableName: 'accommodations',
            rowId: LISTING_ID,
            op: 'UPDATE',
            old: ROW,
            next
        });

        // Act
        const drafts = await accommodations({
            fact: input,
            laterFacts: [],
            read: fakeReadPort(READ_OPTIONS)
        });

        // Assert
        expect(drafts.map((draft) => draft.type)).toEqual(['listing.updated']);
        const draft = expectContractValid(drafts[0]);
        expect(draft.naturalKey).toBe(
            `listing.updated:accommodation:${LISTING_ID}:${TXID}:${FACT_ID}`
        );
        expect(draft.subject).toEqual({ userId: next.owner_id, vertical: 'accommodation' });
        expect(draft.data).toMatchObject({ previousStatus: null, status: 'DRAFT' });
    });

    it('a status and a name change in one UPDATE → two events', async () => {
        // Arrange
        const next = { ...ROW, name: 'Nuevo', publication_status: 'ARCHIVED' };
        const input = fact({
            tableName: 'accommodations',
            rowId: LISTING_ID,
            op: 'UPDATE',
            old: ROW,
            next
        });

        // Act
        const drafts = await accommodations({
            fact: input,
            laterFacts: [],
            read: fakeReadPort(READ_OPTIONS)
        });

        // Assert
        expect(drafts.map((draft) => draft.type)).toEqual([
            'listing.status_changed',
            'listing.updated'
        ]);
        for (const draft of drafts) expectContractValid(draft);
    });

    it.each([
        ['location only', { location: { street: 'Otra', number: '1' } }],
        [
            'an unmapped contact key',
            { contact_info: { ...ROW.contact_info, website: 'https://x.example.com' } }
        ]
    ])('a change of %s → nothing', async (_label, change) => {
        const input = fact({
            tableName: 'accommodations',
            rowId: LISTING_ID,
            op: 'UPDATE',
            old: ROW,
            next: { ...ROW, ...change }
        });
        expect(
            await accommodations({ fact: input, laterFacts: [], read: fakeReadPort(READ_OPTIONS) })
        ).toEqual([]);
    });

    it('venues and experiences emit with their own vertical; experiences have no city of their own', async () => {
        // Arrange
        const experiences = createListingTranslator({ vertical: 'experience' });
        const { location: _location, ...rest } = ROW;
        const input = fact({
            tableName: 'experiences',
            rowId: LISTING_ID,
            op: 'INSERT',
            next: { ...rest, meeting_point: 'Plaza principal' }
        });

        // Act
        const [draft] = await experiences({
            fact: input,
            laterFacts: [],
            read: fakeReadPort({
                destinations: { [DESTINATION_ID]: { name: 'Barrio Norte', city: null } }
            })
        });

        // Assert
        expect(expectContractValid(draft).subject.vertical).toBe('experience');
        expect(draft?.naturalKey).toBe(`listing.created:experience:${LISTING_ID}`);
        expect(draft?.data).toMatchObject({
            vertical: 'experience',
            city: null,
            destinationName: 'Barrio Norte'
        });
    });

    it('AC-22: a closed owner → no email, phone or whatsapp', async () => {
        // Arrange
        const input = fact({
            tableName: 'accommodations',
            rowId: LISTING_ID,
            op: 'UPDATE',
            old: ROW,
            next: { ...ROW, publication_status: 'PURGED' }
        });

        // Act
        const [draft] = await accommodations({
            fact: input,
            laterFacts: [],
            read: fakeReadPort({ ...READ_OPTIONS, closedUserIds: [OWNER_ID] })
        });

        // Assert
        expect(expectContractValid(draft).data).toMatchObject({
            email: null,
            phone: null,
            whatsapp: null,
            status: 'PURGED'
        });
    });
});

describe('listingContact', () => {
    it('follows preferredEmail / preferredPhone, then the fixed fallbacks', () => {
        expect(
            listingContact({
                row: {
                    contact_info: {
                        personalEmail: 'p@example.com',
                        workEmail: 'w@example.com',
                        homePhone: '+541',
                        mobilePhone: '+542',
                        preferredEmail: 'HOME',
                        preferredPhone: 'HOME'
                    }
                },
                ownerClosed: false
            })
        ).toEqual({ email: 'p@example.com', phone: '+541', whatsapp: null });
        expect(
            listingContact({
                row: {
                    contact_info: {
                        personalEmail: 'p@example.com',
                        homePhone: '+541',
                        preferredPhone: 'WORK'
                    }
                },
                ownerClosed: false
            })
        ).toEqual({ email: 'p@example.com', phone: '+541', whatsapp: null });
        expect(listingContact({ row: { contact_info: null }, ownerClosed: false })).toEqual({
            email: null,
            phone: null,
            whatsapp: null
        });
    });
});

const PARTNER = {
    id: PARTNER_ID,
    name: 'Bodega Las Colonias',
    slug: 'bodega-las-colonias',
    contact_info: { workEmail: 'hola@bodega.example.com', whatsapp: '+5493447000111' },
    owner_user_id: OWNER_ID,
    presence_moderated: false,
    content_approved_at: null,
    revoked_at: null,
    deleted_at: null
};

describe('partnerContractStatus (spec 8.6)', () => {
    it.each([
        ['deleted', { deleted_at: '2026-12-01T00:00:00Z', presence_moderated: true }, 'ARCHIVED'],
        [
            'revoked',
            { revoked_at: '2026-12-01T00:00:00Z', content_approved_at: '2026-11-01T00:00:00Z' },
            'ARCHIVED'
        ],
        [
            'moderated',
            { presence_moderated: true, content_approved_at: '2026-11-01T00:00:00Z' },
            'MODERATED'
        ],
        ['content approved', { content_approved_at: '2026-11-01T00:00:00Z' }, 'PUBLISHED'],
        ['otherwise', {}, 'DRAFT']
    ])('%s → %s', (_label, change, expected) => {
        expect(partnerContractStatus({ row: { ...PARTNER, ...change } })).toBe(expected);
    });
});

describe('translatePartnerFact', () => {
    it('INSERT with an owner → listing.created, vertical partner, no place', async () => {
        // Arrange
        const input = fact({
            tableName: 'partners',
            rowId: PARTNER_ID,
            op: 'INSERT',
            next: PARTNER
        });

        // Act
        const drafts = await translatePartnerFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort()
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'listing.created',
            occurredAt: CAPTURED_AT,
            subject: { userId: OWNER_ID, vertical: 'partner' },
            naturalKey: `listing.created:partner:${PARTNER_ID}`,
            data: {
                listingId: PARTNER_ID,
                vertical: 'partner',
                ownerUserId: OWNER_ID,
                name: 'Bodega Las Colonias',
                slug: 'bodega-las-colonias',
                publicUrl: null,
                city: null,
                destinationName: null,
                email: 'hola@bodega.example.com',
                phone: null,
                whatsapp: '+5493447000111',
                status: 'DRAFT',
                previousStatus: null
            }
        });
    });

    it('a partner without an owner emits nothing; its first owner emits listing.created', async () => {
        // Arrange
        const unclaimed = { ...PARTNER, owner_user_id: null };
        const insert = fact({
            tableName: 'partners',
            rowId: PARTNER_ID,
            op: 'INSERT',
            next: unclaimed
        });
        const claim = fact({
            tableName: 'partners',
            rowId: PARTNER_ID,
            op: 'UPDATE',
            old: unclaimed,
            next: PARTNER
        });

        // Act
        const onInsert = await translatePartnerFact({
            fact: insert,
            laterFacts: [],
            read: fakeReadPort()
        });
        const onClaim = await translatePartnerFact({
            fact: claim,
            laterFacts: [],
            read: fakeReadPort()
        });

        // Assert
        expect(onInsert).toEqual([]);
        expect(onClaim.map((draft) => draft.type)).toEqual(['listing.created']);
        expectContractValid(onClaim[0]);
    });

    it('approval of a gold partner → status_changed to PUBLISHED with the partner page', async () => {
        // Arrange
        const next = { ...PARTNER, content_approved_at: '2026-12-04T12:00:00Z' };
        const input = fact({
            tableName: 'partners',
            rowId: PARTNER_ID,
            op: 'UPDATE',
            old: PARTNER,
            next
        });

        // Act
        const drafts = await translatePartnerFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort({ goldOwnerIds: [OWNER_ID] })
        });

        // Assert
        expect(drafts).toHaveLength(1);
        const draft = expectContractValid(drafts[0]);
        expect(draft.naturalKey).toBe(
            `listing.status_changed:partner:${PARTNER_ID}:DRAFT:PUBLISHED:${TXID}:${FACT_ID}`
        );
        expect(draft.data).toMatchObject({
            status: 'PUBLISHED',
            previousStatus: 'DRAFT',
            publicUrl: 'https://hospeda.com.ar/es/partners/bodega-las-colonias/'
        });
    });

    it('a published silver partner has no public URL', async () => {
        const approved = { ...PARTNER, content_approved_at: '2026-12-04T12:00:00Z' };
        const input = fact({
            tableName: 'partners',
            rowId: PARTNER_ID,
            op: 'INSERT',
            next: approved
        });
        const [draft] = await translatePartnerFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort()
        });
        expect(expectContractValid(draft).data).toMatchObject({
            status: 'PUBLISHED',
            publicUrl: null
        });
    });

    it('a watched change that keeps the mapped status (moderated twice) emits nothing', async () => {
        // Arrange: moderated already; approving content does not change MODERATED.
        const old = { ...PARTNER, presence_moderated: true };
        const next = { ...old, content_approved_at: '2026-12-04T12:00:00Z' };
        const input = fact({ tableName: 'partners', rowId: PARTNER_ID, op: 'UPDATE', old, next });

        // Act / Assert
        expect(
            await translatePartnerFact({ fact: input, laterFacts: [], read: fakeReadPort() })
        ).toEqual([]);
    });

    it('revocation → status_changed to ARCHIVED; a closed owner drops the contact (AC-22)', async () => {
        const next = { ...PARTNER, revoked_at: '2026-12-04T12:00:00Z' };
        const input = fact({
            tableName: 'partners',
            rowId: PARTNER_ID,
            op: 'UPDATE',
            old: PARTNER,
            next
        });
        const [draft] = await translatePartnerFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort({ closedUserIds: [OWNER_ID] })
        });
        expect(expectContractValid(draft).data).toMatchObject({
            status: 'ARCHIVED',
            previousStatus: 'DRAFT',
            email: null,
            phone: null,
            whatsapp: null
        });
    });
});
