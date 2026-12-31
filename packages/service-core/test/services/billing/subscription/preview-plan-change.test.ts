import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    origin: vi.fn(),
    originCycle: vi.fn(),
    target: vi.fn(),
    queued: vi.fn(),
    credit: vi.fn(),
    surplus: vi.fn(),
    units: vi.fn(),
    listings: vi.fn(),
    pendingChoice: vi.fn(),
    deadlines: vi.fn(),
    hasCreditedCharge: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => ({})
}));
vi.mock('../../../../src/services/billing/subscription/request-plan-change-support.js', () => ({
    readPlanChangeOrigin: mocks.origin,
    readPlanChangeOriginCycle: mocks.originCycle,
    readPlanChangeTarget: mocks.target,
    readScheduledPlanChange: mocks.queued,
    readSuccessorCredit: mocks.credit
}));
vi.mock('../../../../src/services/billing/subscription/downgrade-surplus-preview.js', () => ({
    previewDowngradeSurplus: mocks.surplus
}));
vi.mock('../../../../src/services/billing/subscription/downgrade-unit-choices.js', () => ({
    readDowngradeUnitChoices: mocks.units,
    readDowngradeListingChoice: mocks.listings,
    readPendingSuccessorKeepSelection: mocks.pendingChoice
}));
vi.mock('../../../../src/services/billing/subscription/plan-change-cycle-deadlines.js', () => ({
    peekCycleDeadlines: mocks.deadlines
}));
vi.mock('../../../../src/services/billing/subscription/successor-window-credit.js', () => ({
    readHasCreditedCharge: mocks.hasCreditedCharge
}));

import { previewPlanChange } from '../../../../src/services/billing/subscription/preview-plan-change.service';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const NOW = new Date('2026-12-27T12:00:00.000Z');
const NEXT_CHARGE = new Date('2027-01-13T12:00:00.000Z');
const input = { userId: id(1), subscriptionId: id(2), billingOptionId: id(3) };
const changeDirection = vi.fn();
const preview = () =>
    previewPlanChange(input, { clock: { now: () => NOW }, changeDirection } as never);
const subscription = {
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    vertical: 'accommodation',
    planVersionId: id(4),
    billingOptionId: id(5),
    nextChargeAt: NEXT_CHARGE
};
const target = {
    id: id(3),
    planVersionId: id(6),
    amount: 1800000,
    currency: 'ARS',
    cycle: 'monthly',
    vertical: 'accommodation'
};

describe('previewPlanChange (P-133, P-134)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.units.mockResolvedValue([]);
        mocks.listings.mockResolvedValue(null);
        mocks.pendingChoice.mockResolvedValue(null);
        mocks.origin.mockResolvedValue({ subscription, providerId: 'pre-1' });
        mocks.originCycle.mockResolvedValue('monthly');
        mocks.target.mockResolvedValue(target);
        mocks.queued.mockResolvedValue(null);
        mocks.credit.mockResolvedValue({ creditDays: 10, unusedMinor: 1 });
        mocks.surplus.mockResolvedValue({ applicable: true, surplusCount: 2 });
        mocks.deadlines.mockResolvedValue({
            version: 1,
            values: { '10': { cardHours: 24 }, '15': { hoursRemaining: 1 } }
        });
        mocks.hasCreditedCharge.mockResolvedValue({ hasCreditedCharge: true });
        changeDirection.mockResolvedValue({ direction: 'DOWN' });
    });

    it('dates a same-cycle downgrade at the next charge and counts the listings that go down', async () => {
        expect(await preview()).toEqual({
            outcome: 'DOWNGRADE',
            amountMinor: 1800000,
            effectiveAt: NEXT_CHARGE,
            listingsToUnpublish: 2
        });
    });

    it.each([
        ['is already due', { effectiveAt: NOW, planMigrationSubscriptionId: null }],
        [
            'is a plan migration',
            { effectiveAt: NEXT_CHARGE, planMigrationSubscriptionId: 'migration' }
        ]
    ])('offers no replacement of a queued change that %s', async (_label, queued) => {
        mocks.queued.mockResolvedValue(queued);

        expect(await preview()).toEqual({ outcome: 'UNAVAILABLE' });
    });

    it('sends an upgrade through authorization, first charged after the unused credit', async () => {
        changeDirection.mockResolvedValue({ direction: 'UP' });

        expect(await preview()).toEqual({
            outcome: 'SUCCESSION',
            amountMinor: 1800000,
            firstChargeAt: new Date('2027-01-06T12:00:00.000Z')
        });
        expect(mocks.surplus).not.toHaveBeenCalled();
    });

    it('sends a downgrade to another billing period through authorization too', async () => {
        mocks.target.mockResolvedValue({ ...target, cycle: 'annual' });

        expect(await preview()).toMatchObject({ outcome: 'SUCCESSION' });
    });

    it('asks no direction for the same plan in another period', async () => {
        mocks.target.mockResolvedValue({ ...target, planVersionId: id(4), cycle: 'annual' });

        expect(await preview()).toMatchObject({ outcome: 'SUCCESSION' });
        expect(changeDirection).not.toHaveBeenCalled();
    });

    it.each([
        ['a subscription that is not active', { status: 'GRACE_PERIOD' }],
        ['a manual payer', { paymentMethod: 'MANUAL' }],
        ['a downgrade without a known charge date', { nextChargeAt: null }],
        ['the option already held', { billingOptionId: id(3) }],
        ['another vertical', { vertical: 'venue' }]
    ])('tells nothing for %s', async (_label, change) => {
        mocks.origin.mockResolvedValue({
            subscription: { ...subscription, ...change },
            providerId: 'pre-1'
        });

        expect(await preview()).toEqual({ outcome: 'UNAVAILABLE' });
    });

    it.each([
        ['a queued downgrade', {}, 'DOWNGRADE', NEXT_CHARGE],
        ['a downgrade to another period', { cycle: 'annual' }, 'SUCCESSION', NOW]
    ])('lists the units left over by %s', async (_label, change, outcome, effectiveAt) => {
        mocks.target.mockResolvedValue({ ...target, ...change });
        mocks.queued.mockResolvedValue({
            effectiveAt: NEXT_CHARGE,
            planMigrationSubscriptionId: null,
            keepSelection: { max_complex_units: [id(7)] }
        });
        const units = [{ limitKey: 'max_complex_units' }];
        mocks.units.mockResolvedValue(units);

        expect(await preview()).toMatchObject({ outcome, units });
        expect(mocks.units).toHaveBeenCalledWith(
            expect.objectContaining({
                effectiveAt,
                stored: { max_complex_units: [id(7)] }
            }),
            expect.anything()
        );
    });

    it('shows the choice already sent with a pending checkout of another period', async () => {
        mocks.target.mockResolvedValue({ ...target, cycle: 'annual' });
        mocks.pendingChoice.mockResolvedValue({ max_complex_units: [id(8)] });
        mocks.units.mockResolvedValue([{ limitKey: 'max_complex_units' }]);

        await preview();

        expect(mocks.units).toHaveBeenCalledWith(
            expect.objectContaining({ stored: { max_complex_units: [id(8)] } }),
            expect.anything()
        );
    });

    describe('from a common plan to one for complexes or hotels (HOS-55)', () => {
        const listings = {
            limitKey: 'max_accommodations',
            targetLimit: 1,
            units: [{ id: id(7), name: 'Casa' }],
            selected: []
        };
        beforeEach(() => {
            mocks.origin.mockResolvedValue({
                subscription,
                providerId: 'pre-1',
                family: 'SINGLE'
            });
            mocks.target.mockResolvedValue({ ...target, family: 'COMPLEX' });
            mocks.listings.mockResolvedValue(listings);
        });

        it('is immediate although it lowers a limit, and lists the common listings', async () => {
            mocks.pendingChoice.mockResolvedValue({ max_accommodations: [id(7)] });

            expect(await preview()).toEqual({
                outcome: 'SUCCESSION',
                amountMinor: 1800000,
                firstChargeAt: new Date('2027-01-06T12:00:00.000Z'),
                fromCommonPlan: true,
                listings
            });
            expect(mocks.listings).toHaveBeenCalledWith(
                expect.objectContaining({
                    effectiveAt: NOW,
                    stored: { max_accommodations: [id(7)] }
                }),
                expect.anything()
            );
        });

        it('lists nothing when no limit goes down', async () => {
            changeDirection.mockResolvedValue({ direction: 'UP' });

            expect(await preview()).toEqual({
                outcome: 'SUCCESSION',
                amountMinor: 1800000,
                firstChargeAt: new Date('2027-01-06T12:00:00.000Z'),
                fromCommonPlan: true
            });
            expect(mocks.listings).not.toHaveBeenCalled();
        });

        it('says so too when it is too close to the next charge', async () => {
            const nextChargeAt = new Date(NOW.getTime() + 60_000);
            mocks.origin.mockResolvedValue({
                subscription: { ...subscription, nextChargeAt },
                providerId: 'pre-1',
                family: 'SINGLE'
            });

            expect(await preview()).toEqual({
                outcome: 'UNAVAILABLE',
                fromCommonPlan: true,
                availableFrom: nextChargeAt
            });
        });

        it('answers as before to any other upgrade too close to the next charge', async () => {
            const nextChargeAt = new Date(NOW.getTime() + 60_000);
            changeDirection.mockResolvedValue({ direction: 'UP' });
            mocks.origin.mockResolvedValue({
                subscription: { ...subscription, nextChargeAt },
                providerId: 'pre-1',
                family: 'SINGLE'
            });
            mocks.target.mockResolvedValue({ ...target, family: 'SINGLE' });

            expect(await preview()).toEqual({ outcome: 'UNAVAILABLE' });
        });

        it.each([
            ['SINGLE', 'SINGLE'],
            ['COMPLEX', 'SINGLE'],
            ['COMPLEX', 'HOTEL'],
            [null, null]
        ])('%s > %s keeps waiting for the end of the period', async (from, to) => {
            mocks.origin.mockResolvedValue({ subscription, providerId: 'pre-1', family: from });
            mocks.target.mockResolvedValue({ ...target, family: to });

            expect(await preview()).toEqual({
                outcome: 'DOWNGRADE',
                amountMinor: 1800000,
                effectiveAt: NEXT_CHARGE,
                listingsToUnpublish: 2
            });
            expect(mocks.listings).not.toHaveBeenCalled();
        });
    });
});
