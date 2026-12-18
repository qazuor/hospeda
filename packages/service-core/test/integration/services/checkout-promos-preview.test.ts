/**
 * HOS-3143: the checkout preview says what the provider will charge first, with
 * the same rules and arithmetic the checkout itself uses, and writes nothing.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { previewCheckoutPromos } from '../../../src/services/billing/promo/checkout-promos-preview.js';
import { closeServiceTestPool } from './helpers.js';
import {
    authorizedAmount,
    type CheckoutFixture,
    checkout,
    checkoutFixture,
    LIST_AMOUNT,
    makeReferee,
    pointProgramAtRefereeCode,
    redemptionsOf,
    refereeRowsOf,
    typedCode
} from './support/checkout-promo-fixtures.js';

afterAll(closeServiceTestPool);

const reasonOf = (error: unknown): string | undefined =>
    (error as { reason?: string } | undefined)?.reason;

const preview = (
    fixture: CheckoutFixture,
    cycle: 'monthly' | 'annual',
    typed?: string
): ReturnType<typeof previewCheckoutPromos> =>
    previewCheckoutPromos({
        userId: fixture.user.id,
        vertical: 'accommodation',
        option: { amount: LIST_AMOUNT, currency: 'ARS', cycle },
        typedCode: typed,
        now: fixture.clock.now()
    });

describe('HOS-3143 previewCheckoutPromos', () => {
    it('previews the referee first charge on a monthly plan, equal to what the checkout then authorizes', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const program = await pointProgramAtRefereeCode();
        await makeReferee(fixture);

        // Act
        const previewed = await preview(fixture, 'monthly');

        // Assert: nothing written by the preview, and the real checkout agrees with it.
        expect(previewed).toEqual({
            codes: [program.code],
            amountMinor: 125_000,
            chargesLeft: 1,
            referral: true
        });
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
        expect(await refereeRowsOf(fixture.user.id)).toEqual([]);
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(
            previewed?.amountMinor
        );
    });

    it('previews nothing for the referee on an annual plan', async () => {
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);

        expect(await preview(fixture, 'annual')).toBeNull();
    });

    it('previews nothing without any promo', async () => {
        const fixture = await checkoutFixture();

        expect(await preview(fixture, 'monthly')).toBeNull();
    });

    it('previews a typed first-payment code without redeeming it', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });

        // Act
        const previewed = await preview(fixture, 'monthly', code.code);

        // Assert
        expect(previewed).toEqual({
            codes: [code.code],
            amountMinor: 200_000,
            chargesLeft: 1,
            referral: false
        });
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
    });

    it('refuses a typed code with the checkout reason', async () => {
        // Arrange: ARS 2.500 - ARS 2.490 = ARS 10, under the provider floor.
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'FIXED', value: 249_000 });

        // Act
        const error = await preview(fixture, 'monthly', code.code).catch(
            (caught: unknown) => caught
        );

        // Assert
        expect(reasonOf(error)).toBe('PROMO_BELOW_PROVIDER_MINIMUM');
    });
});
