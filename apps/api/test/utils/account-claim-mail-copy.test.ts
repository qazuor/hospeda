/**
 * HOS-354 §6.7: the mails about an account created for a customer.
 */

import type { AccountClaimMailCopyInput } from '@repo/notifications';
import { ACCOUNT_CLAIM_REMOVAL_DAYS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveAccountClaimMailCopy } from '../../src/utils/account-claim-mail-copy';

const LOCALES = ['es', 'en', 'pt'] as const;
const INVITE: Omit<Extract<AccountClaimMailCopyInput, { mail: 'INVITE' }>, 'locale'> = {
    mail: 'INVITE',
    inviteId: '11111111-1111-4111-8111-111111111111',
    name: 'Marta',
    expiresAt: '2027-01-07T12:00:00.000Z',
    listingNames: ['Cabañas'],
    reminder: false
};
const OPERATOR: Omit<
    Extract<AccountClaimMailCopyInput, { mail: 'OPERATOR' }>,
    'locale' | 'kind'
> = {
    mail: 'OPERATOR',
    accountEmail: 'marta@example.com',
    listingNames: []
};

describe.each(LOCALES)('claim mails in %s', (locale) => {
    it.each([
        { ...INVITE, locale },
        { ...INVITE, locale, name: null, listingNames: [], reminder: true },
        { ...OPERATOR, locale, kind: 'EXPIRING' as const },
        { ...OPERATOR, locale, kind: 'PUBLISH_FAILED' as const }
    ])('leaves no placeholder unresolved', (input) => {
        expect(JSON.stringify(resolveAccountClaimMailCopy(input))).not.toMatch(/\{\{|MISSING/);
    });

    it('tells the operator when the account is removed', () => {
        const copy = resolveAccountClaimMailCopy({ ...OPERATOR, locale, kind: 'EXPIRING' });

        expect(copy.paragraphs[0]).toContain(String(ACCOUNT_CLAIM_REMOVAL_DAYS));
        expect(copy.reject).toBeNull();
    });

    it('says something else when there is nothing to publish, and always offers to reject', () => {
        const withListing = resolveAccountClaimMailCopy({ ...INVITE, locale });
        const empty = resolveAccountClaimMailCopy({ ...INVITE, locale, listingNames: [] });

        expect(empty.cta).not.toBe(withListing.cta);
        expect(empty.reject).toBeTruthy();
    });
});
