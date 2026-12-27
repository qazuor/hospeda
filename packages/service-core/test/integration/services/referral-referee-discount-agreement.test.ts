// HOS-3442 (A4c.8, AC-13.8): an agreement takes no referee discount and uses up the one of its customer.
import { coveredPeriods, eq, manualPayments } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    readMyRefereeDiscount,
    readRefereeEligibility
} from '../../../src/services/billing/referral/referee-discount.service.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import {
    approveAndActivate,
    authorizedAmount,
    type CheckoutFixture,
    checkout,
    checkoutFixture,
    LIST_AMOUNT,
    makeReferee,
    pointProgramAtRefereeCode,
    redemptionsOf,
    refereeRowsOf,
    statusOf
} from './support/checkout-promo-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const AGREEMENT_AMOUNT = 9_000;

/** A referred customer while the program offers its discount. */
async function refereeWithDiscount() {
    const fixture = await checkoutFixture();
    await pointProgramAtRefereeCode();
    await makeReferee(fixture);
    return fixture;
}

/** A referred customer with an agreement over the venue vertical, and the program discount on. */
async function refereeWithAgreement(
    seed: Omit<NonNullable<Parameters<typeof linkedAgreement>[0]>, 'userId' | 'amountMinor'>
) {
    const fixture = await refereeWithDiscount();
    const agreement = await linkedAgreement({
        amountMinor: AGREEMENT_AMOUNT,
        ...seed,
        userId: fixture.user.id
    });
    return { fixture, agreement };
}

/** What the plans page answers, and what a monthly checkout of another vertical authorizes. */
async function anotherPurchase(fixture: CheckoutFixture) {
    const shown = await readMyRefereeDiscount({
        userId: fixture.user.id,
        now: fixture.clock.now()
    });
    const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
    return {
        eligible: shown.eligible,
        amount: await authorizedAmount(fixture, started.authorizationId)
    };
}
const discounted = { eligible: true, amount: LIST_AMOUNT / 2 };
const fullPrice = { eligible: false, amount: LIST_AMOUNT };

describe('AC-13.8 the discount on another purchase of an agreement customer', () => {
    it.each([
        ['only offered', 'PENDING', discounted],
        ['authorized and not paid yet', 'ACTIVE', fullPrice],
        ['in grace', 'GRACE', fullPrice],
        ['suspended', 'SUSPENDED', fullPrice],
        ['with its end scheduled', 'CANCEL_SCHEDULED', fullPrice],
        // Nobody ever paid these: the customer still has a first purchase ahead.
        ['withdrawn', 'ABANDONED', discounted],
        ['ended without a payment', 'CANCELLED', discounted]
    ] as const)('%s', async (_name, state, expected) => {
        const { fixture } = await refereeWithAgreement({ state });
        expect(await anotherPurchase(fixture)).toEqual(expected);
    });

    it('paid by card and ended', async () => {
        const { fixture, agreement } = await refereeWithAgreement({ state: 'ACTIVE' });
        await creditedCharge(agreement, recordingPorts(agreement).ports);
        await retireAgreements();
        expect(await anotherPurchase(fixture)).toEqual(fullPrice);
    });

    it('paid by transfer and ended', async () => {
        const fixture = await refereeWithDiscount();
        const agreement = await getServiceTestDb().transaction((tx) =>
            seedAgreement({
                tx,
                state: 'CANCELLED',
                paymentMethod: 'MANUAL',
                userId: fixture.user.id
            })
        );
        const at = agreementFixtureNow;
        const [manual] = await getServiceTestDb()
            .insert(manualPayments)
            .values({
                subscriptionId: agreement.payerId,
                periodStart: at,
                status: 'REGISTERED',
                registeredBy: agreement.userId,
                registeredAt: at
            })
            .returning({ id: manualPayments.id });
        await getServiceTestDb().insert(coveredPeriods).values({
            subscriptionId: agreement.payerId,
            periodStart: at,
            creditedAt: at,
            manualPaymentId: manual?.id
        });
        expect(await anotherPurchase(fixture)).toEqual(fullPrice);
    });
});

describe('AC-13.8 the agreement itself', () => {
    it.each([
        ['offered', { state: 'PENDING', approved: false }],
        ['authorized', { state: 'PENDING', approved: true }],
        ['paid', { state: 'ACTIVE' }]
    ] as const)('%s: no promotion, and the amount of its version', async (name, seed) => {
        // Arrange
        const { fixture, agreement } = await refereeWithAgreement(seed);

        // Act
        if (name !== 'offered') await creditedCharge(agreement, recordingPorts(agreement).ports);

        // Assert
        const { snapshot } = await agreement.provider.readAuthorization({
            authorizationId: agreement.authorizationId
        });
        expect(snapshot.amount.amountMinor).toBe(AGREEMENT_AMOUNT);
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
        expect(await refereeRowsOf(fixture.user.id)).toEqual([]);
        const periods = await getServiceTestDb()
            .select()
            .from(coveredPeriods)
            .where(eq(coveredPeriods.subscriptionId, agreement.payerId));
        expect(periods).toHaveLength(name === 'offered' ? 0 : 1);
    });
});

describe('a referee without an agreement', () => {
    it('keeps the discount on the first purchase', async () => {
        const fixture = await refereeWithDiscount();
        expect(await readRefereeEligibility({ userId: fixture.user.id })).toMatchObject({
            eligible: true
        });
        expect(await anotherPurchase(fixture)).toEqual(discounted);
    });

    it('keeps it while an ordinary subscription is active and not paid yet', async () => {
        const fixture = await refereeWithDiscount();
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        await approveAndActivate(fixture, started);
        expect(await statusOf(started.subscriptionId)).toBe('ACTIVE');
        expect((await readRefereeEligibility({ userId: fixture.user.id })).eligible).toBe(true);
    });

    it('keeps it when the agreement in course is of another customer', async () => {
        await linkedAgreement({ state: 'ACTIVE' });
        const fixture = await refereeWithDiscount();
        expect((await readRefereeEligibility({ userId: fixture.user.id })).eligible).toBe(true);
    });
});
