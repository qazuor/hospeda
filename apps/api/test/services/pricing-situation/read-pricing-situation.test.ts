/**
 * HOS-2665: a person who holds a plan through a live permanent grant reads
 * `GRANTED`, with the order inheritance → subscription → grant → vertical.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    inherits: vi.fn(),
    findLiveCommitment: vi.fn(),
    findSellableCurrentVersions: vi.fn(),
    readLivePermanentGrantPlan: vi.fn(),
    findLiveAgreementChildTerms: vi.fn(),
    resolveSubscribeDestinationForUser: vi.fn()
}));

vi.mock('@repo/db', () => ({
    and: vi.fn(),
    eq: vi.fn(),
    getDb: vi.fn(),
    trials: {},
    subscriptionModel: { findLiveCommitment: mocks.findLiveCommitment },
    planCatalogModel: { findSellableCurrentVersions: mocks.findSellableCurrentVersions }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    readLivePermanentGrantPlan: mocks.readLivePermanentGrantPlan,
    findLiveAgreementChildTerms: mocks.findLiveAgreementChildTerms
}));

vi.mock('../../../src/routes/billing-subscription/tourist-vip-inheritance', () => ({
    touristVipInheritance: { inherits: mocks.inherits }
}));

vi.mock('../../../src/services/listing-publication/subscribe-destination.service', () => ({
    resolveSubscribeDestinationForUser: mocks.resolveSubscribeDestinationForUser
}));

import { readPricingSituation } from '../../../src/services/pricing-situation/read-pricing-situation';
import { injectClock } from '../../../src/utils/clock';

injectClock({ clock: { now: () => new Date('2026-11-27T12:00:00.000Z') } });

const userId = '00000000-0000-4000-8000-000000000001';
const grant = {
    planId: '00000000-0000-4000-8000-0000000000a1',
    planVersionId: '00000000-0000-4000-8000-0000000000b1',
    planName: 'Turista VIP',
    since: new Date('2026-11-01T10:00:00.000Z')
};
const granted = {
    situation: 'GRANTED',
    planId: grant.planId,
    planVersionId: grant.planVersionId,
    planName: 'Turista VIP',
    since: '2026-11-01T10:00:00.000Z'
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.inherits.mockResolvedValue(false);
    mocks.findLiveCommitment.mockResolvedValue(null);
    mocks.findSellableCurrentVersions.mockResolvedValue([{ id: 'sellable' }]);
    mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: null });
    mocks.findLiveAgreementChildTerms.mockResolvedValue(null);
    mocks.resolveSubscribeDestinationForUser.mockResolvedValue({ destination: 'COVERED' });
});

describe('HOS-2665 readPricingSituation with a live permanent grant', () => {
    it('reports GRANTED for a tourist VIP held through a grant instead of CHECKOUT', async () => {
        // Arrange
        mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: grant });

        // Act
        const result = await readPricingSituation({ userId, vertical: 'tourist' });

        // Assert
        expect(result).toEqual(granted);
        expect(mocks.readLivePermanentGrantPlan).toHaveBeenCalledWith({
            userId,
            vertical: 'tourist'
        });
        expect(mocks.findSellableCurrentVersions).not.toHaveBeenCalled();
    });

    it('still reports CHECKOUT for a tourist without a grant', async () => {
        expect(await readPricingSituation({ userId, vertical: 'tourist' })).toEqual({
            situation: 'CHECKOUT'
        });
    });

    it('keeps inherited tourist VIP first, before reading any grant', async () => {
        mocks.inherits.mockResolvedValue(true);
        mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: grant });

        expect(await readPricingSituation({ userId, vertical: 'tourist' })).toEqual({
            situation: 'TOURIST_VIP_INHERITED'
        });
        expect(mocks.readLivePermanentGrantPlan).not.toHaveBeenCalled();
    });

    for (const vertical of ['accommodation', 'venue', 'experience'] as const) {
        it(`reports GRANTED for a ${vertical} host covered by a grant instead of COVERED`, async () => {
            mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: grant });

            expect(await readPricingSituation({ userId, vertical })).toEqual(granted);
            expect(mocks.resolveSubscribeDestinationForUser).not.toHaveBeenCalled();
        });
    }

    it('keeps COVERED for a host covered by something other than a grant', async () => {
        const getDb = (await import('@repo/db')).getDb as unknown as ReturnType<typeof vi.fn>;
        getDb.mockReturnValue({
            select: () => ({
                from: () => ({ where: () => ({ limit: async () => [] }) })
            })
        });

        expect(await readPricingSituation({ userId, vertical: 'accommodation' })).toEqual({
            situation: 'COVERED'
        });
    });

    const subscriptionIn = (status: string) => ({
        status,
        planVersionId: '00000000-0000-4000-8000-0000000000c1',
        billingOptionId: '00000000-0000-4000-8000-0000000000d1'
    });

    for (const status of ['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'] as const) {
        it(`lets a paid ${status} subscription win over a grant`, async () => {
            const subscription = subscriptionIn(status);
            mocks.findLiveCommitment.mockResolvedValue({ subscription });
            mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: grant });

            for (const vertical of ['tourist', 'accommodation'] as const) {
                expect(await readPricingSituation({ userId, vertical })).toEqual({
                    situation: 'SUBSCRIBED',
                    ...subscription
                });
            }
        });
    }

    for (const status of ['PENDING_AUTHORIZATION', 'PAUSED', 'SUSPENDED'] as const) {
        it(`keeps GRANTED when the live subscription is ${status} (not paid in force)`, async () => {
            mocks.findLiveCommitment.mockResolvedValue({ subscription: subscriptionIn(status) });
            mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: grant });

            for (const vertical of ['tourist', 'accommodation'] as const) {
                expect(await readPricingSituation({ userId, vertical })).toEqual(granted);
            }
        });
    }

    it('keeps SUBSCRIBED/PENDING_AUTHORIZATION when there is no grant', async () => {
        const subscription = subscriptionIn('PENDING_AUTHORIZATION');
        mocks.findLiveCommitment.mockResolvedValue({ subscription });

        expect(await readPricingSituation({ userId, vertical: 'tourist' })).toEqual({
            situation: 'SUBSCRIBED',
            ...subscription
        });
    });
});

describe('HOS-3443 readPricingSituation with a live agreement child', () => {
    const terms = (status: string, paymentMethod: 'CARD' | 'MANUAL' = 'CARD') => ({
        agreementId: '00000000-0000-4000-8000-0000000000e1',
        status,
        paymentMethod
    });

    it('reports AGREEMENT with PENDING_AUTHORIZATION exactly when the child is', async () => {
        mocks.findLiveAgreementChildTerms.mockResolvedValue(terms('PENDING_AUTHORIZATION'));

        expect(await readPricingSituation({ userId, vertical: 'accommodation' })).toEqual({
            situation: 'AGREEMENT',
            agreementId: '00000000-0000-4000-8000-0000000000e1',
            agreementState: 'PENDING_AUTHORIZATION',
            paymentMethod: 'CARD'
        });
        expect(mocks.findLiveCommitment).not.toHaveBeenCalled();
    });

    it('reports AGREEMENT with INCLUDED for any other live child status', async () => {
        for (const status of [
            'ACTIVE',
            'GRACE_PERIOD',
            'PAUSED',
            'SUSPENDED',
            'CANCEL_SCHEDULED'
        ]) {
            mocks.findLiveAgreementChildTerms.mockResolvedValue(terms(status, 'MANUAL'));

            expect(await readPricingSituation({ userId, vertical: 'accommodation' })).toEqual({
                situation: 'AGREEMENT',
                agreementId: '00000000-0000-4000-8000-0000000000e1',
                agreementState: 'INCLUDED',
                paymentMethod: 'MANUAL'
            });
        }
    });

    it('wins over a live permanent grant', async () => {
        mocks.findLiveAgreementChildTerms.mockResolvedValue(terms('ACTIVE'));
        mocks.readLivePermanentGrantPlan.mockResolvedValue({ plan: grant });

        expect(await readPricingSituation({ userId, vertical: 'accommodation' })).toEqual({
            situation: 'AGREEMENT',
            agreementId: '00000000-0000-4000-8000-0000000000e1',
            agreementState: 'INCLUDED',
            paymentMethod: 'CARD'
        });
    });

    it('yields to inherited tourist VIP', async () => {
        mocks.inherits.mockResolvedValue(true);
        mocks.findLiveAgreementChildTerms.mockResolvedValue(terms('ACTIVE'));

        expect(await readPricingSituation({ userId, vertical: 'tourist' })).toEqual({
            situation: 'TOURIST_VIP_INHERITED'
        });
        expect(mocks.findLiveAgreementChildTerms).not.toHaveBeenCalled();
    });
});
