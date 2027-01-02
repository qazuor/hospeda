import { describe, expect, it } from 'vitest';
import { describeAdminSubscriptionOwner } from '../../../../src/services/billing/subscription/admin-subscription-owner';

const userId = '22222222-2222-4222-8222-222222222222';
const stored = {
    userId,
    displayName: 'Ana',
    firstName: null,
    lastName: null,
    email: 'ana@example.test',
    deletedAt: null
};

describe('describeAdminSubscriptionOwner', () => {
    it('answers none of the placeholders of a closed account', () => {
        expect(
            describeAdminSubscriptionOwner({
                ...stored,
                displayName: 'deleted-user',
                email: `deleted-${userId}@pseudonym.invalid`
            })
        ).toEqual({ id: userId, displayName: null, deleted: true });
    });

    it('treats an empty display name as none', () => {
        expect(describeAdminSubscriptionOwner({ ...stored, displayName: ' ' })).toEqual({
            id: userId,
            email: 'ana@example.test',
            displayName: null,
            deleted: false
        });
    });

    it('answers no owner without an account', () => {
        expect(describeAdminSubscriptionOwner({ ...stored, userId: null })).toBeNull();
    });
});
