/**
 * HOS-2780 AC-6 (users row of the 7.3 table) and AC-22: `users` facts become
 * `user.created`, `user.updated` and `account.closed`, and a closed account's facts
 * carry no personal field.
 */
import { describe, expect, it } from 'vitest';
import { translateUserFact } from '../../../../src/services/integration';
import {
    CAPTURED_AT,
    expectContractValid,
    FACT_ID,
    fact,
    fakeReadPort,
    TXID
} from './translator-test-kit';

const USER_ID = 'a3e1c2d4-5b6f-4a7e-8c9d-0e1f2a3b4c5d';
const CREATED_AT = '2026-12-01T10:20:05.123456-03:00';

const ROW = {
    id: USER_ID,
    created_at: CREATED_AT,
    email: 'ana@example.com',
    display_name: 'Ana Gómez',
    first_name: 'Ana',
    last_name: 'Gómez',
    contact_info: {
        mobilePhone: '+5493442555123',
        whatsapp: '+5493442555123',
        workPhone: null,
        homePhone: '  ',
        website: 'https://ana.example.com'
    },
    location: { city: 'Concepción del Uruguay', region: 'Entre Ríos', country: 'AR' },
    lifecycle_state: 'ACTIVE',
    deleted_at: null
};

const EXPECTED_DATA = {
    userId: USER_ID,
    email: 'ana@example.com',
    displayName: 'Ana Gómez',
    firstName: 'Ana',
    lastName: 'Gómez',
    phones: { mobile: '+5493442555123', whatsapp: '+5493442555123', work: null, home: null },
    city: 'Concepción del Uruguay',
    region: 'Entre Ríos',
    createdAt: '2026-12-01T13:20:05.123Z'
};

describe('translateUserFact', () => {
    it('INSERT → user.created at created_at with the full contract data', async () => {
        // Arrange
        const input = fact({ tableName: 'users', rowId: USER_ID, op: 'INSERT', next: ROW });

        // Act
        const drafts = await translateUserFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort()
        });

        // Assert
        expect(drafts).toHaveLength(1);
        const draft = expectContractValid(drafts[0]);
        expect(draft).toEqual({
            type: 'user.created',
            occurredAt: new Date('2026-12-01T13:20:05.123Z'),
            subject: { userId: USER_ID, vertical: null },
            naturalKey: `user.created:${USER_ID}`,
            data: EXPECTED_DATA
        });
    });

    it('UPDATE of a contract field → user.updated at the capture instant', async () => {
        // Arrange
        const next = { ...ROW, contact_info: { ...ROW.contact_info, workPhone: '+5493442400100' } };
        const input = fact({ tableName: 'users', rowId: USER_ID, op: 'UPDATE', old: ROW, next });

        // Act
        const drafts = await translateUserFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort()
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'user.updated',
            occurredAt: CAPTURED_AT,
            subject: { userId: USER_ID, vertical: null },
            naturalKey: `user.updated:${USER_ID}:${TXID}:${FACT_ID}`,
            data: { ...EXPECTED_DATA, phones: { ...EXPECTED_DATA.phones, work: '+5493442400100' } }
        });
    });

    it.each([
        [
            'a contact key the contract does not carry',
            { contact_info: { ...ROW.contact_info, website: 'https://x.example.com' } }
        ],
        ['lifecycle_state', { lifecycle_state: 'INACTIVE' }],
        [
            'a location key the contract does not carry',
            { location: { ...ROW.location, country: 'UY' } }
        ],
        ['whitespace only around a value', { first_name: '  Ana  ' }]
    ])('UPDATE of %s → nothing', async (_label, change) => {
        // Arrange
        const input = fact({
            tableName: 'users',
            rowId: USER_ID,
            op: 'UPDATE',
            old: ROW,
            next: { ...ROW, ...change }
        });

        // Act / Assert
        expect(
            await translateUserFact({ fact: input, laterFacts: [], read: fakeReadPort() })
        ).toEqual([]);
    });

    it('the closure UPDATE → account.closed only, at deleted_at, with no personal field', async () => {
        // Arrange: what accountClosureModel.closeAccount writes.
        const closed = {
            ...ROW,
            email: `deleted-${USER_ID}@pseudonym.invalid`,
            display_name: 'deleted-user',
            first_name: null,
            last_name: null,
            contact_info: { ...ROW.contact_info, mobilePhone: null, whatsapp: null },
            deleted_at: '2027-02-10T11:00:00-03:00'
        };
        const input = fact({
            tableName: 'users',
            rowId: USER_ID,
            op: 'UPDATE',
            old: ROW,
            next: closed
        });
        const read = fakeReadPort({ closedUserIds: [USER_ID] });

        // Act
        const drafts = await translateUserFact({ fact: input, laterFacts: [], read });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'account.closed',
            occurredAt: new Date('2027-02-10T14:00:00.000Z'),
            subject: { userId: USER_ID, vertical: null },
            naturalKey: `account.closed:${USER_ID}`,
            data: { userId: USER_ID }
        });
    });

    it('a plain soft delete (real mailbox kept) is not a closure', async () => {
        // Arrange
        const input = fact({
            tableName: 'users',
            rowId: USER_ID,
            op: 'UPDATE',
            old: ROW,
            next: { ...ROW, deleted_at: '2027-02-10T14:00:00Z' }
        });

        // Act / Assert: no contract field changed, so nothing at all.
        expect(
            await translateUserFact({ fact: input, laterFacts: [], read: fakeReadPort() })
        ).toEqual([]);
    });

    it.each([
        ['INSERT', null],
        ['UPDATE', ROW]
    ] as const)('AC-22: a %s fact of a user closed at translation time → nothing', async (op, old) => {
        // Arrange: captured before the closure, translated after it.
        const input = fact({
            tableName: 'users',
            rowId: USER_ID,
            op,
            old,
            next: { ...ROW, display_name: 'Ana G.' }
        });
        const read = fakeReadPort({ closedUserIds: [USER_ID] });

        // Act
        const drafts = await translateUserFact({ fact: input, laterFacts: [], read });

        // Assert
        expect(drafts).toEqual([]);
        expect(read.calls).toEqual([`isUserClosed:${USER_ID}`]);
    });

    it('quarantines (does not invent) an unreadable created_at', async () => {
        // Arrange
        const input = fact({
            tableName: 'users',
            rowId: USER_ID,
            op: 'INSERT',
            next: { ...ROW, created_at: 'not a date' }
        });

        // Act
        const [draft] = await translateUserFact({
            fact: input,
            laterFacts: [],
            read: fakeReadPort()
        });

        // Assert: the empty createdAt fails the schema, so insert quarantines it.
        expect(draft?.data).toMatchObject({ createdAt: '' });
        expect(draft?.occurredAt).toEqual(CAPTURED_AT);
    });
});
