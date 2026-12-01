import {
    billingOptions,
    eq,
    payments,
    plans,
    planVersions,
    promoCodes,
    promoRedemptions,
    receipts,
    sql,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { takeReceiptSnapshot } from '../../../src/services/billing/payment/receipt-snapshot.js';
import { createPromoChargePolicy } from '../../../src/services/billing/promo/promo-charge-policy.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    isServiceTestDbAvailable
} from './helpers.js';
import { paymentFixture } from './support/payment-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { retirePromoFixtures, seedPromoRedemption } from './support/promo-fixtures.js';

afterAll(closeServiceTestPool);
afterEach(retirePromoFixtures);

async function subscriptionAnchor(subscriptionId: string) {
    const [row] = await getServiceTestDb()
        .select({
            planVersionId: subscriptions.planVersionId,
            billingOptionId: subscriptions.billingOptionId,
            slug: plans.slug
        })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(eq(subscriptions.id, subscriptionId));
    if (!row?.planVersionId || !row.billingOptionId) throw new Error('anchor missing');
    return {
        planVersionId: row.planVersionId,
        billingOptionId: row.billingOptionId,
        slug: row.slug
    };
}

async function codeOf(redemptionId: string): Promise<string> {
    const [row] = await getServiceTestDb()
        .select({ code: promoCodes.code })
        .from(promoRedemptions)
        .innerJoin(promoCodes, eq(promoCodes.id, promoRedemptions.promoCodeId))
        .where(eq(promoRedemptions.id, redemptionId));
    if (!row) throw new Error('promo code missing');
    return row.code;
}

describe('HOS-2687 Mercado Pago receipt snapshot', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'AC-1/AC-3/AC-2: freezes list price, one line per promo and the plan, unchanged by a later plan and price change',
        async () => {
            // Arrange: 250000 monthly, 20% then a fixed 10000 -> 200000 - 10000 = 190000
            const fixture = await paymentFixture();
            const chargeCreatedAt = fixture.clock.now();
            const percentage = await seedPromoRedemption({
                subscriptionId: fixture.started.subscriptionId,
                userId: fixture.user.id,
                discountKind: 'PERCENTAGE',
                value: 20,
                remainingCharges: 2,
                redeemedAt: new Date(chargeCreatedAt.getTime() - 2)
            });
            const flat = await seedPromoRedemption({
                subscriptionId: fixture.started.subscriptionId,
                userId: fixture.user.id,
                discountKind: 'FIXED',
                value: 10_000,
                remainingCharges: 2,
                redeemedAt: new Date(chargeCreatedAt.getTime() - 1)
            });
            const anchor = await subscriptionAnchor(fixture.started.subscriptionId);
            const [pending] = await getServiceTestDb()
                .insert(payments)
                .values({
                    subscriptionId: fixture.started.subscriptionId,
                    amount: 190_000,
                    currency: 'ARS',
                    status: 'PENDING',
                    provider: fixture.link.provider,
                    providerFactId: `snapshot-${crypto.randomUUID()}`,
                    factAt: chargeCreatedAt
                })
                .returning();

            // Act
            await creditPayment(
                { paymentId: pending!.id, chargeCreatedAt },
                {
                    clock: fixture.clock,
                    promoCharges: createPromoChargePolicy(),
                    promoExhaustion: fixture.promoExhaustion
                }
            );

            // Assert
            const periodEnd = new Date(chargeCreatedAt.getTime());
            periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
            const expected = {
                schemaVersion: 1,
                amounts: {
                    currency: 'ARS',
                    subtotalMinor: 250_000,
                    discounts: [
                        {
                            code: await codeOf(percentage.redemptionId),
                            discountKind: 'PERCENTAGE',
                            value: 20,
                            amountMinor: 50_000
                        },
                        {
                            code: await codeOf(flat.redemptionId),
                            discountKind: 'FIXED',
                            value: 10_000,
                            amountMinor: 10_000
                        }
                    ],
                    totalMinor: 190_000,
                    totalSource: 'CHARGED'
                },
                plan: {
                    planVersionId: anchor.planVersionId,
                    slug: anchor.slug,
                    name: 'Payment plan'
                },
                vertical: 'accommodation',
                cycle: 'monthly',
                period: {
                    start: chargeCreatedAt.toISOString(),
                    end: periodEnd.toISOString()
                }
            };
            const [receipt] = await getServiceTestDb()
                .select()
                .from(receipts)
                .where(eq(receipts.paymentId, pending!.id));
            expect(receipt?.dataSnapshot).toEqual(expected);

            // Arrange (AC-2): raise the old price and move the subscription to another plan.
            await getServiceTestDb()
                .update(billingOptions)
                .set({ amount: 400_000 })
                .where(eq(billingOptions.id, anchor.billingOptionId));
            const planId = (
                await getServiceTestPool().query<{ id: string }>(
                    'INSERT INTO plan (vertical, slug, name) VALUES ($1, $2, $3) RETURNING id',
                    ['accommodation', `snapshot-next-${crypto.randomUUID()}`, 'Next plan']
                )
            ).rows[0]?.id;
            const [version] = await getServiceTestDb()
                .insert(planVersions)
                .values({
                    planId: planId!,
                    vertical: 'accommodation',
                    rank: nextPlanVersionRank(),
                    sellable: true,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                })
                .returning();
            const [option] = await getServiceTestDb()
                .insert(billingOptions)
                .values({
                    planVersionId: version!.id,
                    cycle: 'annual',
                    amount: 2_000_000,
                    currency: 'ARS'
                })
                .returning();
            await getServiceTestDb()
                .update(subscriptions)
                .set({ planVersionId: version!.id, billingOptionId: option!.id })
                .where(eq(subscriptions.id, fixture.started.subscriptionId));

            // Assert (AC-2): the issued receipt still carries the charge-time data.
            const [after] = await getServiceTestDb()
                .select({ dataSnapshot: receipts.dataSnapshot })
                .from(receipts)
                .where(eq(receipts.id, receipt!.id));
            expect(after?.dataSnapshot).toEqual(expected);
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'stores the plan but no amounts when the charge does not match the list price',
        async () => {
            // Arrange
            const fixture = await paymentFixture();
            const [pending] = await getServiceTestDb()
                .insert(payments)
                .values({
                    subscriptionId: fixture.started.subscriptionId,
                    amount: 123_456,
                    currency: 'ARS',
                    status: 'PENDING',
                    provider: fixture.link.provider,
                    providerFactId: `snapshot-mismatch-${crypto.randomUUID()}`,
                    factAt: fixture.clock.now()
                })
                .returning();

            // Act
            await creditPayment(
                { paymentId: pending!.id, chargeCreatedAt: fixture.clock.now() },
                { clock: fixture.clock }
            );

            // Assert
            const [receipt] = await getServiceTestDb()
                .select({ dataSnapshot: receipts.dataSnapshot })
                .from(receipts)
                .where(eq(receipts.paymentId, pending!.id));
            expect(receipt?.dataSnapshot).toMatchObject({
                schemaVersion: 1,
                amounts: null,
                vertical: 'accommodation',
                cycle: 'monthly'
            });
            expect(receipt?.dataSnapshot?.plan?.name).toBe('Payment plan');
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a snapshot read that fails in Postgres leaves the outer transaction usable (real SAVEPOINT)',
        async () => {
            // Arrange
            const fixture = await paymentFixture();
            const providerFactId = `snapshot-savepoint-${crypto.randomUUID()}`;

            // Act: inside one real transaction, a failing SQL read in the snapshot build,
            // then more writes on the same transaction, then commit.
            const snapshot = await getServiceTestDb().transaction(async (tx) => {
                const taken = await takeReceiptSnapshot({
                    tx,
                    context: { test: 'savepoint' },
                    build: async (savepoint) => {
                        await savepoint.execute(sql`select 1 / 0`);
                        return null;
                    }
                });
                await tx.insert(payments).values({
                    subscriptionId: fixture.started.subscriptionId,
                    amount: 100,
                    currency: 'ARS',
                    status: 'PENDING',
                    provider: fixture.link.provider,
                    providerFactId,
                    factAt: fixture.clock.now()
                });
                return taken;
            });

            // Assert
            expect(snapshot).toBeNull();
            const written = await getServiceTestDb()
                .select({ id: payments.id })
                .from(payments)
                .where(eq(payments.providerFactId, providerFactId));
            expect(written).toHaveLength(1);
        }
    );
});
