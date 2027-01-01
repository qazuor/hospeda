import { describe, expect, it, vi } from 'vitest';
import { readAgreementCustomerEligibility } from '../../../src/services/billing-agreement/read-customer-eligibility';

const mocks = vi.hoisted(() => ({
    findAccountById: vi.fn(),
    usable: vi.fn(),
    own: vi.fn(),
    blockers: vi.fn()
}));
vi.mock('@repo/db', () => ({
    accountAccessGrantModel: { findAccountById: mocks.findAccountById },
    getDb: () => ({}),
    and: vi.fn(),
    eq: vi.fn(),
    isNull: vi.fn(),
    partnerApplicationModel: {},
    partners: {}
}));
vi.mock('@repo/service-core', () => ({
    assertNotOwnAgreement: mocks.own,
    isAccountUsable: mocks.usable,
    isAccountUnclaimed: vi.fn(),
    classifyAgreementOfferBlockers: vi.fn(),
    findAgreementBlockers: mocks.blockers,
    readCustomerOpenAgreements: vi.fn(),
    ServiceError: class extends Error {
        constructor(
            public code: string,
            message: string,
            _details?: unknown,
            public reason?: string
        ) {
            super(message);
        }
    }
}));
vi.mock('../../../src/utils/clock', () => ({
    getClock: () => ({ clock: { now: () => new Date('2027-01-01T00:00:00Z') } })
}));
describe('customer eligibility availability', () => {
    it.each([
        'banned',
        'system'
    ])('rejects an unusable %s account before reading its titles', async () => {
        mocks.findAccountById.mockResolvedValue({ id: 'customer' });
        mocks.usable.mockReturnValue(false);
        await expect(
            readAgreementCustomerEligibility({
                userId: 'customer',
                actor: { id: 'staff' } as Parameters<
                    typeof readAgreementCustomerEligibility
                >[0]['actor']
            })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_CUSTOMER_UNAVAILABLE' });
        expect(mocks.usable).toHaveBeenCalledWith({
            account: { id: 'customer' },
            now: new Date('2027-01-01T00:00:00Z')
        });
        expect(mocks.blockers).not.toHaveBeenCalled();
    });
});
