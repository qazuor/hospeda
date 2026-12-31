import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { assertOfferClosureActor } from '../../../../src/services/billing/agreement/offer-closure-actor';
import { ServiceError } from '../../../../src/types';

const staff = (id: string) => ({
    id,
    roles: [],
    permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
});

describe('who may close an offered payer', () => {
    it('never lets staff close their own offer (ACC_28)', () => {
        expect(() =>
            assertOfferClosureActor({ actor: staff('customer'), customerUserId: 'customer' })
        ).toThrow(ServiceError);
    });

    it('lets staff close the offer of somebody else', () => {
        expect(() =>
            assertOfferClosureActor({ actor: staff('staff'), customerUserId: 'customer' })
        ).not.toThrow();
    });

    it('hides a foreign offer from an owner', () => {
        expect(() =>
            assertOfferClosureActor({
                actor: { id: 'other', offerOwner: true },
                customerUserId: 'customer'
            })
        ).toThrow(ServiceError);
    });
});
