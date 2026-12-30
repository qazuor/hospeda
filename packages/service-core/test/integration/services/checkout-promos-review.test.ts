/**
 * HOS-3104 review findings on the checkout promo attach, against the real
 * database and the payments fake (lies ON, M1 off):
 *
 * - H1: a code typed on the pending row S1 KEEPS (retry after a rejected
 *   creation) is judged against the promos the row already holds.
 * - L1: a code the replacement would refuse is refused BEFORE S1 replaces a
 *   reusable attempt (which cancels its live preapproval).
 * - L2: resubmitting a code the user already holds on the attempt is idempotent.
 * - M2: the referee discount follows from a `CHARGE_DECLINED` attempt of
 *   ANOTHER vertical only once its preapproval was seen cancelled (HOS-4534);
 *   until then Mercado Pago may still charge it.
 * - L3: the referee discount respects the program code's vertical restriction.
 */
import {
    coveredPeriods,
    eq,
    manualPayments,
    promoCodes,
    providerLinks,
    subscriptions
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { composePromoAmount } from '../../../src/services/billing/promo/promo-composition.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    authorizedAmount,
    type CheckoutFixture,
    checkout,
    checkoutFixture,
    LIST_AMOUNT,
    makeReferee,
    monthlyOptionIn,
    pointProgramAtRefereeCode,
    redemptionsOf,
    statusOf,
    typedCode
} from './support/checkout-promo-fixtures.js';

afterAll(closeServiceTestPool);

const reasonOf = (error: unknown): string | undefined =>
    (error as { reason?: string } | undefined)?.reason;

/** Makes the next authorization creation fail, so S1 keeps the row for a RECREATE. */
function rejectNextCreation(fixture: CheckoutFixture) {
    return vi.spyOn(fixture.provider, 'authorize').mockRejectedValueOnce(
        new PaymentProviderError({
            code: 'REJECTED',
            capability: 'authorize',
            message: 'Rejected by fake provider'
        })
    );
}

/** The only subscription row of the fixture's user. */
async function onlyRowOf(fixture: CheckoutFixture) {
    const rows = await getServiceTestDb()
        .select({ id: subscriptions.id, status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.userId, fixture.user.id));
    expect(rows).toHaveLength(1);
    return rows[0]!;
}

describe('H1 a code typed on the kept pending row (RECREATE)', () => {
    it('refuses a code the referee discount already on the row cannot combine with', async () => {
        // Arrange: the referee's first creation is rejected; the row keeps REFERIDO-50.
        const fixture = await checkoutFixture();
        const program = await pointProgramAtRefereeCode();
        await makeReferee(fixture);
        const authorize = rejectNextCreation(fixture);
        await expect(
            checkout(fixture, { billingOptionId: fixture.monthlyOptionId })
        ).rejects.toBeDefined();
        const kept = await onlyRowOf(fixture);
        const code = await typedCode({
            discountKind: 'PERCENTAGE',
            value: 20,
            stackable: false,
            usableWithAnotherActive: false
        });

        // Act
        const error = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        }).catch((caught: unknown) => caught);

        // Assert: refused, nothing attached, the provider was not asked again.
        expect(reasonOf(error)).toBe('PROMO_NOT_COMBINABLE');
        const redemptions = await redemptionsOf(fixture.user.id);
        expect(redemptions.map((row) => [row.promoCodeId, row.subscriptionId])).toEqual([
            [program.id, kept.id]
        ]);
        expect(authorize).toHaveBeenCalledTimes(1);
    });

    it('refuses a code that, with the promos on the row, breaks the provider floor', async () => {
        // Arrange: ARS 2.500 - 2.000 (kept) - 495 (typed) = ARS 5 < ARS 15.
        const fixture = await checkoutFixture();
        const keptCode = await typedCode({ discountKind: 'FIXED', value: 200_000 });
        rejectNextCreation(fixture);
        await expect(
            checkout(fixture, {
                billingOptionId: fixture.monthlyOptionId,
                promoCode: keptCode.code
            })
        ).rejects.toBeDefined();
        const code = await typedCode({ discountKind: 'FIXED', value: 49_500 });

        // Act
        const error = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        }).catch((caught: unknown) => caught);

        // Assert
        expect(reasonOf(error)).toBe('PROMO_BELOW_PROVIDER_MINIMUM');
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.promoCodeId)).toEqual([
            keptCode.id
        ]);
    });

    it('still attaches a legitimately stackable code, composed with the kept one', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const keptCode = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        rejectNextCreation(fixture);
        await expect(
            checkout(fixture, {
                billingOptionId: fixture.monthlyOptionId,
                promoCode: keptCode.code
            })
        ).rejects.toBeDefined();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 10 });

        // Act
        const started = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Assert
        const expected = composePromoAmount({
            listAmountMinor: LIST_AMOUNT,
            promos: [
                { discountKind: 'PERCENTAGE', value: 20 },
                { discountKind: 'PERCENTAGE', value: 10 }
            ]
        }).amountMinor;
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(expected);
        const redemptions = await redemptionsOf(fixture.user.id);
        expect(redemptions.map((row) => row.promoCodeId).sort()).toEqual(
            [keptCode.id, code.id].sort()
        );
        expect(new Set(redemptions.map((row) => row.subscriptionId))).toEqual(
            new Set([started.subscriptionId])
        );
    });
});

describe('L1 a code the replacement would refuse, typed on a reusable attempt', () => {
    it.each([
        {
            name: 'not combinable',
            kept: { discountKind: 'PERCENTAGE', value: 20 },
            typed: {
                discountKind: 'PERCENTAGE',
                value: 10,
                stackable: false,
                usableWithAnotherActive: false
            },
            reason: 'PROMO_NOT_COMBINABLE'
        },
        {
            name: 'below the provider floor',
            kept: { discountKind: 'FIXED', value: 200_000 },
            typed: { discountKind: 'FIXED', value: 49_500 },
            reason: 'PROMO_BELOW_PROVIDER_MINIMUM'
        }
    ] as const)('is refused ($name) before the live attempt is replaced', async ({
        kept,
        typed,
        reason
    }) => {
        // Arrange: a reusable pending attempt holding a code.
        const fixture = await checkoutFixture();
        const keptCode = await typedCode(kept);
        const first = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: keptCode.code
        });
        const code = await typedCode(typed);
        const cancel = vi.spyOn(fixture.provider, 'cancel');

        // Act
        const error = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        }).catch((caught: unknown) => caught);

        // Assert: refused, and the live attempt and its preapproval are untouched.
        expect(reasonOf(error)).toBe(reason);
        expect(await statusOf(first.subscriptionId)).toBe('PENDING_AUTHORIZATION');
        expect(cancel).not.toHaveBeenCalled();
        const read = await fixture.provider.readAuthorization({
            authorizationId: first.authorizationId
        });
        expect(read.snapshot.status).not.toBe('cancelled');
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.promoCodeId)).toEqual([
            keptCode.id
        ]);
    });

    it('still replaces the attempt for a stackable code, carrying the kept one', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const keptCode = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        const first = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: keptCode.code
        });
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 10 });

        // Act
        const second = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Assert
        expect(second.subscriptionId).not.toBe(first.subscriptionId);
        expect(await statusOf(first.subscriptionId)).toBe('ABANDONED');
        const redemptions = await redemptionsOf(fixture.user.id);
        expect(redemptions.map((row) => row.subscriptionId)).toEqual([
            second.subscriptionId,
            second.subscriptionId
        ]);
    });
});

describe('L2 resubmitting a code the user already holds on the attempt', () => {
    it('reuses the attempt when the own redemption filled the quota', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20, totalQuota: 1 });
        const first = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Act
        const again = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Assert
        expect(again).toEqual(first);
        expect(await redemptionsOf(fixture.user.id)).toHaveLength(1);
    });

    it('reuses the attempt when the code window closed after it was attached', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20 });
        const first = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });
        await getServiceTestDb()
            .update(promoCodes)
            .set({ validUntil: new Date(fixture.clock.now().getTime() - 1) })
            .where(eq(promoCodes.id, code.id));

        // Act
        const again = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Assert
        expect(again).toEqual(first);
    });

    it('retries a rejected creation with the code the kept row already holds', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        const code = await typedCode({ discountKind: 'PERCENTAGE', value: 20, totalQuota: 1 });
        rejectNextCreation(fixture);
        await expect(
            checkout(fixture, { billingOptionId: fixture.monthlyOptionId, promoCode: code.code })
        ).rejects.toBeDefined();

        // Act
        const started = await checkout(fixture, {
            billingOptionId: fixture.monthlyOptionId,
            promoCode: code.code
        });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(200_000);
        expect(await redemptionsOf(fixture.user.id)).toHaveLength(1);
    });
});

describe('M2 the referee discount across verticals', () => {
    async function refereeWithDeadAttempt(status: 'CHARGE_DECLINED' | 'ABANDONED') {
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode();
        await makeReferee(fixture);
        const first = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status })
            .where(eq(subscriptions.id, first.subscriptionId));
        return { fixture, first, venueOptionId: await monthlyOptionIn('venue') };
    }

    /** What the provider re-read writes when it sees the preapproval `cancelled`. */
    const markSeenCancelled = async (subscriptionId: string) => {
        const marked = await getServiceTestDb()
            .update(providerLinks)
            .set({ cancelledSeenAt: new Date() })
            .where(eq(providerLinks.subscriptionId, subscriptionId))
            .returning({ id: providerLinks.id });
        expect(marked).toHaveLength(1);
    };

    /**
     * A period covered by a manual payment. An automatic one would make the
     * referee ineligible earlier and never reach the carry condition.
     */
    const coverPeriod = async (subscriptionId: string, registeredBy: string) => {
        const now = new Date();
        const [payment] = await getServiceTestDb()
            .insert(manualPayments)
            .values({
                subscriptionId,
                periodStart: now,
                status: 'REGISTERED',
                registeredBy,
                registeredAt: now
            })
            .returning({ id: manualPayments.id });
        await getServiceTestDb().insert(coveredPeriods).values({
            subscriptionId,
            manualPaymentId: payment?.id,
            periodStart: now,
            creditedAt: now
        });
    };

    it('is carried from a CHARGE_DECLINED attempt whose preapproval was seen cancelled (HOS-4534)', async () => {
        // Arrange
        const { fixture, first, venueOptionId } = await refereeWithDeadAttempt('CHARGE_DECLINED');
        await markSeenCancelled(first.subscriptionId);

        // Act
        const started = await checkout(fixture, { billingOptionId: venueOptionId });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(125_000);
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.subscriptionId)).toEqual([
            started.subscriptionId
        ]);
    });

    it('is NOT carried from a declined attempt that covered a period, even seen cancelled', async () => {
        // Arrange: money moved on it, so its discount was used there.
        const { fixture, first, venueOptionId } = await refereeWithDeadAttempt('CHARGE_DECLINED');
        await markSeenCancelled(first.subscriptionId);
        await coverPeriod(first.subscriptionId, fixture.user.id);

        // Act
        const started = await checkout(fixture, { billingOptionId: venueOptionId });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.subscriptionId)).toEqual([
            first.subscriptionId
        ]);
    });

    it('is NOT carried from a CHARGE_DECLINED attempt not yet seen cancelled', async () => {
        // Arrange: the accommodation attempt holds an approved preapproval MP may still charge.
        const { fixture, first, venueOptionId } = await refereeWithDeadAttempt('CHARGE_DECLINED');

        // Act
        const started = await checkout(fixture, { billingOptionId: venueOptionId });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.subscriptionId)).toEqual([
            first.subscriptionId
        ]);
    });

    it('is carried from an ABANDONED attempt of another vertical', async () => {
        const { fixture, venueOptionId } = await refereeWithDeadAttempt('ABANDONED');

        const started = await checkout(fixture, { billingOptionId: venueOptionId });

        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(125_000);
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.subscriptionId)).toEqual([
            started.subscriptionId
        ]);
    });
});

describe('L3 the referee discount and the program code verticals', () => {
    it('is not applied in a vertical the program code is not valid for', async () => {
        // Arrange
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode({ verticals: ['venue'] });
        await makeReferee(fixture);

        // Act
        const started = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        expect(await redemptionsOf(fixture.user.id)).toEqual([]);
        // Leave the program on an all-verticals code for the rest of the file.
        await pointProgramAtRefereeCode();
    });

    it('is applied in a vertical the program code lists', async () => {
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode({ verticals: ['venue'] });
        await makeReferee(fixture);
        const venueOptionId = await monthlyOptionIn('venue');

        const started = await checkout(fixture, { billingOptionId: venueOptionId });

        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(125_000);
        await pointProgramAtRefereeCode();
    });

    it('is not carried into a vertical the held code is not valid for', async () => {
        // Arrange: held on an ABANDONED accommodation attempt, code valid for accommodation only.
        const fixture = await checkoutFixture();
        await pointProgramAtRefereeCode({ verticals: ['accommodation'] });
        await makeReferee(fixture);
        const first = await checkout(fixture, { billingOptionId: fixture.monthlyOptionId });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, first.subscriptionId));
        const venueOptionId = await monthlyOptionIn('venue');

        // Act
        const started = await checkout(fixture, { billingOptionId: venueOptionId });

        // Assert
        expect(await authorizedAmount(fixture, started.authorizationId)).toBe(LIST_AMOUNT);
        expect((await redemptionsOf(fixture.user.id)).map((row) => row.subscriptionId)).toEqual([
            first.subscriptionId
        ]);
        await pointProgramAtRefereeCode();
    });
});
