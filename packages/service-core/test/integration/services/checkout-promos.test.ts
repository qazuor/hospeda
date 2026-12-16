/**
 * HOS-3104: promo codes from the first payment, and the automatic referee
 * discount, against the real database and the payments fake (lies ON, M1 off).
 */
import { domainEvent, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { catchUpPromoExhaustion } from '../../../src/services/billing/promo/promo-exhaustion-catch-up.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    approveAndActivate,
    authorizedAmount,
    checkout,
    checkoutFixture,
    creditFirstCharge,
    LIST_AMOUNT,
    makeReferee,
    pointProgramAtRefereeCode,
    redemptionsOf,
    refereeRowsOf,
    statusOf,
    typedCode
} from './support/checkout-promo-fixtures.js';

afterAll(closeServiceTestPool);

const reasonOf = (error: unknown): string | undefined =>
    (error as { reason?: string } | undefined)?.reason;

describe('HOS-3104 a typed code at checkout', () => {
    it('discounts the FIRST payment: the preapproval is created at the composed amount', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });

        // Act
        const started = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(200_000);
        const redemptions = await redemptionsOf(fixture.user.id);
        expect(redemptions).toEqual([
            {
                id: expect.any(String),
                promoCodeId: code.id,
                subscriptionId: started.subscriptionId,
                remainingCharges: 1
            }
        ]);
    });

    it('without a code, sends the list amount as before', async () => {
        const fixture = await checkoutFixture();

        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });

        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
    });

    it('refuses a code that would push the charge under the provider floor, and starts nothing', async () => {
        // Arrange: ARS 2.500 - ARS 2.490 = ARS 10 < ARS 15.
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'FIXED', value: 249_000 });

        // Act
        const error = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        }).catch((caught: unknown) => caught);

        // Assert
        expect(reasonOf(error)).toBe('PROMO_BELOW_PROVIDER_MINIMUM');
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
        const rows = await getServiceTestDb()
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(eq(subscriptions.userId, fixture.user.id));
        expect(rows).toEqual([]);
    });

    it('refuses a system code typed by a person as if it did not exist', async () => {
        const fixture = await checkoutFixture();
        const code = await typedCode({
            discountKind: 'PERCENTAGE',
            value: 50,
            systemPurpose: 'REFERRAL_REFEREE'
        });

        const error = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        }).catch((caught: unknown) => caught);

        expect(reasonOf(error)).toBe('PROMO_CODE_NOT_FOUND');
    });

    it('carries the code to the new attempt when the pending one is replaced', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        const first = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code,
            payerEmail: 'first@example.test'
        });

        // Act: a different payer email replaces the pending attempt (S39), no code typed.
        const second = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            payerEmail: 'second@example.test'
        });

        // Assert
        expect(second.subscriptionId).not.toBe(first.subscriptionId);
        expect(await statusOf(first.subscriptionId)).toBe('ABANDONED');
        expect(await authorizedAmount(fixture, second.authorizationId)).toBe(200_000);
        const redemptions = await redemptionsOf(fixture.user.id);
        expect(redemptions).toHaveLength(1);
        expect(redemptions[0]?.subscriptionId).toBe(second.subscriptionId);
        expect(redemptions[0]?.remainingCharges).toBe(1);
    });
});

describe('HOS-3104 the automatic referee discount', () => {
    it('applies the program code to an attributed referee on a monthly plan', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const program = await pointProgramAtRefereeCode();
        const referralId = await makeReferee(fixture);

        // Act
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(125_000);
        const [redemption] = await redemptionsOf(fixture.user.id);
        expect(redemption?.promoCodeId).toBe(program.id);
        expect(redemption?.subscriptionId).toBe(started.subscriptionId);
        const rows = await refereeRowsOf(fixture.user.id);
        expect(rows.map((row) => [row.referralId, row.promoRedemptionId])).toEqual([
            [referralId, redemption?.id]
        ]);
    });

    it('gives nothing on an annual plan', async () => {
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);

        const started = await checkout(fixture, { billingOptionId: fixture.annualOptionId });

        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
    });

    it('gives nothing to a user who was not referred', async () => {
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();

        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });

        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
    });

    it('gives nothing while the program is disabled', async () => {
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode({ enabled: false });
        await makeReferee(fixture);

        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });

        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        // Leave the program enabled for the rest of the file.
        await pointProgramAtRefereeCode();
    });

    it('refuses a typed code the exclusive referee discount cannot combine with', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 10 });

        // Act
        const error = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        }).catch((caught: unknown) => caught);

        // Assert: the transaction rolled back, the referee discount stays unused.
        expect(reasonOf(error)).toBe('PROMO_NOT_COMBINABLE');
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
        expect(await refereeRowsOf(fixture.user.id)).toEqual([]);
    });

    it('is carried, never redeemed twice, when the attempt is replaced', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);
        const first = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            payerEmail: 'first@example.test'
        });

        // Act
        const second = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            payerEmail: 'second@example.test'
        });

        // Assert
        expect(await statusOf(first.subscriptionId)).toBe('ABANDONED');
        expect(await authorizedAmount(fixture, second.authorizationId)).toBe(125_000);
        const redemptions = await redemptionsOf(fixture.user.id);
        expect(redemptions.map((row) => row.subscriptionId)).toEqual([second.subscriptionId]);
        expect(await refereeRowsOf(fixture.user.id)).toHaveLength(1);
    });

    it('M6: a first charge credited BEFORE activation is caught up, restoring the list amount once', async () => {
        // Arrange: the charge notice beats the authorization notice.
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        await creditFirstCharge(fixture, {
            subscriptionId: started.subscriptionId,
            amount: 125_000
        });
        expect(await statusOf(started.subscriptionId)).toBe('PENDING_AUTHORIZATION');
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(125_000);
        const changeAmount = vi.spyOn(fixture.provider, 'changeAmount');

        // Act
        await approveAndActivate(fixture, started);

        // Assert
        expect(await statusOf(started.subscriptionId)).toBe('ACTIVE');
        expect(changeAmount).toHaveBeenCalledTimes(1);
        expect(changeAmount.mock.calls[0]?.[0].amount).toEqual({
            amountMinor: LIST_AMOUNT,
            currency: 'ARS'
        });
        const decisions = await getServiceTestDb()
            .select({ id: domainEvent.id })
            .from(domainEvent)
            .where(eq(domainEvent.entityId, started.subscriptionId));
        expect(decisions.length).toBeGreaterThan(0);

        // Idempotent: a second catch-up finds the recorded decision.
        const again = await catchUpPromoExhaustion(
            { subscriptionId: started.subscriptionId },
            { provider: fixture.provider, clock: fixture.clock }
        );
        expect(again.ran).toBe(0);
        expect(changeAmount).toHaveBeenCalledTimes(1);
    });

    it('a first charge credited AFTER activation restores the list amount through P1', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        await approveAndActivate(fixture, started);
        const changeAmount = vi.spyOn(fixture.provider, 'changeAmount');

        // Act
        await creditFirstCharge(fixture, {
            subscriptionId: started.subscriptionId,
            amount: 125_000
        });

        // Assert
        expect(changeAmount).toHaveBeenCalledTimes(1);
        expect(changeAmount.mock.calls[0]?.[0].amount.amountMinor).toBe(LIST_AMOUNT);
        const [redemption] = await redemptionsOf(fixture.user.id);
        expect(redemption?.remainingCharges).toBe(0);

        // The catch-up on a later activation finds P1's own S30 decision.
        const again = await catchUpPromoExhaustion(
            { subscriptionId: started.subscriptionId },
            { provider: fixture.provider, clock: fixture.clock }
        );
        expect(again.ran).toBe(0);
    });
});
