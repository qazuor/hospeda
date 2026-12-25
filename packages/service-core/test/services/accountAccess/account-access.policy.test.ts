/** HOS-354 §6.1: who may enter whose account (AC-1 to AC-4). */
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    decideAccountEntry,
    isAccountUsable
} from '../../../src/services/accountAccess/account-access.policy';

const NOW = new Date('2026-12-24T12:00:00.000Z');
const LIVE = { deletedAt: null, banned: false, banExpires: null, isSystemAccount: false };
type Input = Parameters<typeof decideAccountEntry>[0];

const decide = (
    operator: Partial<Input['operator']> = {},
    subject: Partial<Input['subject']> = {},
    liveGrantId: string | null = 'grant'
) =>
    decideAccountEntry({
        operator: {
            id: 'operator',
            ...LIVE,
            permissions: [PermissionEnum.ACCOUNT_ACT_AS],
            ...operator
        },
        subject: { id: 'subject', ...LIVE, permissions: [], ...subject },
        liveGrantId,
        now: NOW
    });
const MANAGER = { permissions: [PermissionEnum.ACCOUNT_ACT_AS_MANAGE] };
const STAFF = { permissions: [PermissionEnum.ACCESS_PANEL_ADMIN] };

describe('decideAccountEntry', () => {
    it('lets an operator in with a live grant, and names it', () => {
        expect(decide()).toEqual({ allowed: true, grantId: 'grant' });
    });

    it('lets a manager into any live account without a grant', () => {
        expect(decide(MANAGER, STAFF, null)).toEqual({ allowed: true, grantId: null });
        expect(decide(MANAGER, {}, 'grant')).toEqual({ allowed: true, grantId: null });
    });

    it('lets a system account operate: the flag only limits the account entered', () => {
        expect(decide({ ...MANAGER, isSystemAccount: true }, {}, null)).toEqual({
            allowed: true,
            grantId: null
        });
    });

    it.each([
        ['WITHOUT_GRANT', {}, {}, null],
        ['WITHOUT_PERMISSION', { permissions: [] }, {}, 'grant'],
        ['SUBJECT_IS_STAFF', {}, STAFF, 'grant'],
        ['SELF', { ...MANAGER, id: 'subject' }, {}, null],
        ['SUBJECT_UNAVAILABLE', MANAGER, { deletedAt: NOW }, null],
        ['SUBJECT_UNAVAILABLE', MANAGER, { banned: true }, null],
        ['SUBJECT_UNAVAILABLE', MANAGER, { isSystemAccount: true }, null],
        ['OPERATOR_UNAVAILABLE', { ...MANAGER, deletedAt: NOW }, {}, null],
        ['OPERATOR_UNAVAILABLE', { banned: true }, {}, 'grant']
    ] as const)('refuses with %s', (refusal, operator, subject, grantId) => {
        expect(decide(operator as object, subject as object, grantId)).toEqual({
            allowed: false,
            refusal
        });
    });
});

describe('isAccountUsable', () => {
    it.each([
        [new Date(NOW.getTime() - 1), true],
        [new Date(NOW.getTime() + 1), false],
        [null, false]
    ])('a ban that expires at %s leaves it usable: %s', (banExpires, usable) => {
        expect(isAccountUsable({ account: { ...LIVE, banned: true, banExpires }, now: NOW })).toBe(
            usable
        );
    });
});
