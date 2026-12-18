/**
 * HOS-3143: the checkout preview says what the provider will charge first, with
 * the same rules and arithmetic the checkout itself uses, and writes nothing.
 */
import { eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { previewCheckoutPromos } from '../../../src/services/billing/promo/checkout-promos-preview.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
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

/** Previews a monthly option of any vertical, optionally over the pending row S1 would replace. */
const previewIn = (
    fixture: CheckoutFixture,
    input: {
        readonly vertical: 'accommodation';
        readonly typed?: string;
        readonly pendingSubscriptionId?: string;
    }
): ReturnType<typeof previewCheckoutPromos> =>
    previewCheckoutPromos({
        userId: fixture.user.id,
        vertical: input.vertical,
        option: { amount: LIST_AMOUNT, currency: 'ARS', cycle: 'monthly' },
        typedCode: input.typed,
        pendingSubscriptionId: input.pendingSubscriptionId ?? null,
        now: fixture.clock.now()
    });

/**
 * Leaves the user an ABANDONED accommodation attempt that holds `code`. A typed code is
 * carried only within its own vertical (the referee discount alone crosses verticals).
 */
async function abandonedAttemptHolding(fixture: CheckoutFixture, code: string) {
    const first = await checkout(fixture, {
        billingOptionId: fixture.monthlyOptionId,
        promoCode: code
    });
    await getServiceTestDb()
        .update(subscriptions)
        .set({ status: 'ABANDONED' })
        .where(eq(subscriptions.id, first.subscriptionId));
    return first;
}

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
            later: [{ fromCharge: 2, amountMinor: LIST_AMOUNT }],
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
            later: [{ fromCharge: 2, amountMinor: LIST_AMOUNT }],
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

    it('previews a redemption carried from an abandoned attempt, without moving it', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        const first = await abandonedAttemptHolding(fixture, code.code);

        // Act
        const previewed = await previewIn(fixture, { vertical: 'accommodation' });

        // Assert: the redemption stays where it was, and the real checkout agrees.
        expect(previewed).toEqual({
            codes: [code.code],
            amountMinor: 200_000,
            chargesLeft: 1,
            later: [{ fromCharge: 2, amountMinor: LIST_AMOUNT }],
            referral: false
        });
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.subscriptionId)).toEqual([
            first.subscriptionId
        ]);
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(200_000);
    });

    it('steps the later charges down as stackable promos of different lengths end', async () => {
        // Arrange: a carried 10% for 3 charges plus a typed 20% for the first charge.
        const fixture = await checkoutFixture();
        const threeCharges = await typedCode({
            discountKind: 'PERCENTAGE',
            value: 10,
            durationCharges: 3
        });
        const firstCharge = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        await abandonedAttemptHolding(fixture, threeCharges.code);

        // Act
        const previewed = await previewIn(fixture, {
            vertical: 'accommodation',
            typed: firstCharge.code
        });

        // Assert: ARS 1.800 once, ARS 2.250 for charges 2-3, the list price from the 4th.
        expect(previewed).toEqual({
            codes: [threeCharges.code, firstCharge.code],
            amountMinor: 180_000,
            chargesLeft: 1,
            later: [
                { fromCharge: 2, amountMinor: 225_000 },
                { fromCharge: 4, amountMinor: LIST_AMOUNT }
            ],
            referral: false
        });
        const started = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: firstCharge.code
        });
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(180_000);
    });

    it('previews a typed code over the pending attempt it would replace, with its held promo', async () => {
        // Arrange: a pending attempt already holds a stackable 10% for 3 charges.
        const fixture = await checkoutFixture();
        const held = await typedCode({ discountKind: 'PERCENTAGE', value: 10, durationCharges: 3 });
        const typed = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        const pending = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: held.code
        });
        const before = await redemptionsOf(fixture.user.id);

        // Act
        const previewed = await previewIn(fixture, {
            vertical: 'accommodation',
            typed: typed.code,
            pendingSubscriptionId: pending.subscriptionId
        });

        // Assert: both promos are composed in, and the preview wrote nothing.
        expect(previewed).toEqual({
            codes: [held.code, typed.code],
            amountMinor: 180_000,
            chargesLeft: 1,
            later: [
                { fromCharge: 2, amountMinor: 225_000 },
                { fromCharge: 4, amountMinor: LIST_AMOUNT }
            ],
            referral: false
        });
        expect(await redemptionsOf(fixture.user.id)).toEqual(before);
        const started = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: typed.code
        });
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(180_000);
    });
});
