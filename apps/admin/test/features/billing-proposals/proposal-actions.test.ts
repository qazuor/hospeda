/** The actions of each status, against the table of section 11 of the spec (HOS-3308). */

import { COMMERCIAL_PROPOSAL_STATUSES, type CommercialProposalStatus } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    type GetProposalActionsInput,
    getProposalActions,
    type ProposalAction
} from '@/features/billing-proposals/lib/proposal-actions';

const valid = { isExpired: false };
const expired = { isExpired: true };

const TABLE: readonly (readonly [string, GetProposalActionsInput, readonly ProposalAction[]])[] = [
    [
        'a first draft',
        { status: 'DRAFT', hasDraft: true, lastIssued: null },
        ['saveDraft', 'issue', 'discardDraft']
    ],
    [
        'a draft beside a valid issued version',
        { status: 'DRAFT', hasDraft: true, lastIssued: valid },
        ['saveDraft', 'issue', 'discardDraft', 'send']
    ],
    [
        'a draft beside an expired version',
        { status: 'DRAFT', hasDraft: true, lastIssued: expired },
        ['saveDraft', 'issue', 'discardDraft']
    ],
    [
        'an issued one',
        { status: 'ISSUED', hasDraft: false, lastIssued: valid },
        ['send', 'accept', 'reject', 'newVersion']
    ],
    [
        'an expired one',
        { status: 'EXPIRED', hasDraft: false, lastIssued: expired },
        ['reject', 'renew']
    ],
    [
        'an accepted one',
        { status: 'ACCEPTED', hasDraft: false, lastIssued: valid },
        ['send', 'undo', 'convert', 'newVersion']
    ],
    [
        'an accepted one whose validity ended, which nothing asks to renew (AC-4.9)',
        { status: 'ACCEPTED', hasDraft: false, lastIssued: expired },
        ['undo', 'convert', 'newVersion']
    ],
    [
        'a rejected one',
        { status: 'REJECTED', hasDraft: false, lastIssued: expired },
        ['undo', 'newVersion']
    ],
    ['a converted one', { status: 'CONVERTED', hasDraft: false, lastIssued: expired }, []],
    ['an erased one', { status: 'ERASED', hasDraft: false, lastIssued: valid }, []],
    ['an erased one with a draft', { status: 'ERASED', hasDraft: true, lastIssued: valid }, []]
];

describe('getProposalActions', () => {
    it.each(TABLE)('should offer the right actions for %s', (_, input, expected) => {
        expect(getProposalActions({ ...input, canCreateAgreement: true })).toEqual(expected);
    });

    it('should not offer the agreement without its permission (AC-6.8)', () => {
        const input = { status: 'ACCEPTED', hasDraft: false, lastIssued: valid } as const;
        expect(getProposalActions(input)).not.toContain('convert');
        expect(getProposalActions({ ...input, canCreateAgreement: false })).not.toContain(
            'convert'
        );
    });

    it('should cover every status', () => {
        const covered = new Set<CommercialProposalStatus>(TABLE.map(([, { status }]) => status));
        expect([...covered].sort()).toEqual([...COMMERCIAL_PROPOSAL_STATUSES].sort());
    });
});
