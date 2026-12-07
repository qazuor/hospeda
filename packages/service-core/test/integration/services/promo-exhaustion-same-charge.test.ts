import { billingOptions, eq, payments, receipts, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { createPromoChargePolicy } from '../../../src/services/billing/promo/promo-charge-policy.js';
import { createPromoExhaustion } from '../../../src/services/billing/promo/promo-exhaustion.service.js';
import { closeServiceTestPool, getServiceTestDb, isServiceTestDbAvailable } from './helpers.js';
import { paymentFixture } from './support/payment-fixtures.js';
import { retirePromoFixtures, seedPromoRedemption } from './support/promo-fixtures.js';

afterAll(closeServiceTestPool);
afterEach(retirePromoFixtures);

describe('HOS-2693 two promos exhausted by the same charge', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'AC-2: the last amount sent to the provider is the list price and the receipt keeps both discount lines',
        async () => {
            // Arrange: list 3_500_000, 15% (-525_000) then a fixed 100_000 -> 2_875_000.
            const fixture = await paymentFixture();
            const [subscription] = await getServiceTestDb()
                .select({ billingOptionId: subscriptions.billingOptionId })
                .from(subscriptions)
                .where(eq(subscriptions.id, fixture.started.subscriptionId));
            await getServiceTestDb()
                .update(billingOptions)
                .set({ amount: 3_500_000 })
                .where(eq(billingOptions.id, subscription!.billingOptionId!));
            const chargeCreatedAt = fixture.clock.now();
            await seedPromoRedemption({
                subscriptionId: fixture.started.subscriptionId,
                userId: fixture.user.id,
                discountKind: 'PERCENTAGE',
                value: 15,
                remainingCharges: 1,
                redeemedAt: new Date(chargeCreatedAt.getTime() - 2)
            });
            await seedPromoRedemption({
                subscriptionId: fixture.started.subscriptionId,
                userId: fixture.user.id,
                discountKind: 'FIXED',
                value: 100_000,
                remainingCharges: 1,
                redeemedAt: new Date(chargeCreatedAt.getTime() - 1)
            });
            const [pending] = await getServiceTestDb()
                .insert(payments)
                .values({
                    subscriptionId: fixture.started.subscriptionId,
                    amount: 2_875_000,
                    currency: 'ARS',
                    status: 'PENDING',
                    provider: fixture.link.provider,
                    providerFactId: `same-charge-${crypto.randomUUID()}`,
                    factAt: chargeCreatedAt
                })
                .returning();
            const changeAmount = vi.spyOn(fixture.provider, 'changeAmount');

            // Act
            await creditPayment(
                { paymentId: pending!.id, chargeCreatedAt },
                {
                    clock: fixture.clock,
                    promoCharges: createPromoChargePolicy(),
                    promoExhaustion: createPromoExhaustion({
                        provider: fixture.provider,
                        clock: fixture.clock
                    })
                }
            );

            // Assert
            expect(changeAmount).toHaveBeenCalled();
            const lastCall = changeAmount.mock.calls.at(-1)?.[0];
            expect(lastCall?.amount).toEqual({ amountMinor: 3_500_000, currency: 'ARS' });
            expect(
                (
                    await fixture.provider.readAuthorization({
                        authorizationId: fixture.started.authorizationId
                    })
                ).snapshot.amount.amountMinor
            ).toBe(3_500_000);
            const [receipt] = await getServiceTestDb()
                .select()
                .from(receipts)
                .where(eq(receipts.paymentId, pending!.id));
            const snapshot = receipt?.dataSnapshot as {
                amounts: {
                    subtotalMinor: number;
                    totalMinor: number;
                    discounts: { amountMinor: number }[];
                };
            };
            expect(snapshot.amounts.subtotalMinor).toBe(3_500_000);
            expect(snapshot.amounts.totalMinor).toBe(2_875_000);
            expect(snapshot.amounts.discounts.map((line) => -line.amountMinor)).toEqual([
                -525_000, -100_000
            ]);
        }
    );
});
