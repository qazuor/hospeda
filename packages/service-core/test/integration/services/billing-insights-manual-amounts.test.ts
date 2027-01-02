/**
 * HOS-3707 (F7.3a): the amount of a manual payment, which the table does not store.
 *
 * The registrations run through the real writers (MP1, MP3's status, MP6), so the allocation
 * and the receipt are the ones production leaves behind.
 */
import {
    billingOptions,
    coveredPeriods,
    type DrizzleClient,
    eq,
    manualPayments,
    receipts,
    type SelectSubscription,
    subscriptions,
    users
} from '@repo/db';
import { PermissionEnum, ReceiptSnapshotSchema, RoleEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    createCutExpectedAmountPolicy,
    registerManualPayment,
    registerUnallocatedManualPayment,
    resolveManualPaymentAmounts
} from '../../../src/index.js';
import { issueReceipt } from '../../../src/services/billing/payment/issue-receipt.js';
import { buildManualReceiptSnapshot } from '../../../src/services/billing/payment/receipt-snapshot.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import { seedDecrease } from './support/agreement-insights-fixtures.js';
import { seedInsightsPrincipal, seedInsightsPromo } from './support/insights-fixtures.js';
import { seedMoneyManualPayment } from './support/insights-money-fixtures.js';

const PRICE = 3_000_000;
const LATER_PRICE = 4_500_000;
const now = new Date('2026-09-04T12:00:00.000Z');
const periodStart = new Date('2026-09-03T12:00:00.000Z');
const clock = { now: () => now };

afterAll(closeServiceTestPool);

type InstallmentStatus = 'AWAITING' | 'DECLARED_UNPAID' | 'REGISTERED';

async function seed(input: { readonly status: string; readonly installment: InstallmentStatus }) {
    const db = getServiceTestDb();
    const subscription = await seedInsightsPrincipal(db, {
        amountMinor: PRICE,
        paymentMethod: 'MANUAL',
        status: input.status
    });
    if (input.status !== 'PENDING_AUTHORIZATION')
        await db
            .update(subscriptions)
            .set({
                nextChargeAt: new Date('2026-10-03T12:00:00.000Z'),
                ...(input.status === 'GRACE_PERIOD'
                    ? {
                          graceStartedAt: periodStart,
                          graceEndsAt: new Date('2026-09-20T12:00:00.000Z')
                      }
                    : {})
            })
            .where(eq(subscriptions.id, subscription.id));
    const [admin] = await db
        .insert(users)
        .values({
            email: `insights-admin-${crypto.randomUUID()}@example.test`,
            displayName: 'Insights admin',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!admin) throw new Error('admin missing');
    const manualPaymentId = await seedInstallment(db, {
        subscription,
        status: input.installment,
        adminId: admin.id
    });
    const actor = {
        id: admin.id,
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT]
    };
    return { db, subscription, manualPaymentId, actor };
}

async function seedInstallment(
    db: DrizzleClient,
    input: {
        readonly subscription: SelectSubscription;
        readonly status: InstallmentStatus;
        readonly adminId: string;
    }
): Promise<string> {
    const registered = input.status === 'REGISTERED';
    const [row] = await db
        .insert(manualPayments)
        .values({
            subscriptionId: input.subscription.id,
            periodStart,
            status: input.status,
            createdAt: new Date('2026-09-01T12:00:00.000Z'),
            registeredBy: registered ? input.adminId : null,
            registeredAt: registered ? now : null
        })
        .returning({ id: manualPayments.id });
    if (!row) throw new Error('installment missing');
    return row.id;
}

/** Raises the price of the option in place, after the payment. */
async function changePrice(db: DrizzleClient, subscription: SelectSubscription): Promise<void> {
    if (!subscription.billingOptionId) throw new Error('option missing');
    await db
        .update(billingOptions)
        .set({ amount: LATER_PRICE })
        .where(eq(billingOptions.id, subscription.billingOptionId));
}

/** Leaves a subscription without plan or option: the policy has no period price for it. */
async function removePrice(db: DrizzleClient, subscription: SelectSubscription): Promise<void> {
    await db
        .update(subscriptions)
        .set({ class: 'COMPLEMENTO', planVersionId: null, billingOptionId: null })
        .where(eq(subscriptions.id, subscription.id));
}

async function resolveOne(manualPaymentId: string) {
    const amounts = await resolveManualPaymentAmounts({
        manualPaymentIds: [manualPaymentId],
        executor: getServiceTestDb()
    });
    return amounts.get(manualPaymentId);
}

/** What the customer's screen computes (`read-own-manual-installments.ts`). */
async function amountTheCustomerSees(db: DrizzleClient, subscription: SelectSubscription) {
    const expected = await createCutExpectedAmountPolicy().expectedAmount({
        subscription,
        purpose: { kind: 'PERIOD', chargeCreatedAt: periodStart },
        executor: db
    });
    return expected.kind === 'COMPARABLE' ? expected.amountMinor : null;
}

describe('AC-F7a-1.7: a registered installment that covers a period', () => {
    it('takes the frozen total of its receipt, even if the price changed afterwards', async () => {
        const fixture = await seed({ status: 'PENDING_AUTHORIZATION', installment: 'AWAITING' });
        await registerManualPayment(
            {
                actor: fixture.actor,
                subscriptionId: fixture.subscription.id,
                manualPaymentId: fixture.manualPaymentId
            },
            { clock, afterActivation: async () => ({ touristVipCancelled: 0 }) }
        );
        await changePrice(fixture.db, fixture.subscription);

        expect(await resolveOne(fixture.manualPaymentId)).toEqual({
            kind: 'KNOWN',
            amountMinor: PRICE,
            currency: 'ARS',
            source: 'RECEIPT'
        });

        // A released period stays the period it paid for.
        await fixture.db
            .update(coveredPeriods)
            .set({ releasedAt: now })
            .where(eq(coveredPeriods.manualPaymentId, fixture.manualPaymentId));
        expect(await resolveOne(fixture.manualPaymentId)).toMatchObject({ amountMinor: PRICE });
    });

    // MP1 freezes no amounts while a promo is in force, so no manual registration leaves a
    // discounted receipt today. This one goes through the real issuer with a valid snapshot.
    it('takes the total of a discounted receipt, not its subtotal', async () => {
        const fixture = await seed({ status: 'ACTIVE', installment: 'REGISTERED' });
        await fixture.db.insert(coveredPeriods).values({
            subscriptionId: fixture.subscription.id,
            periodStart,
            manualPaymentId: fixture.manualPaymentId,
            creditedAt: now
        });
        const { planVersionId } = fixture.subscription;
        if (!planVersionId) throw new Error('version missing');
        const snapshot = ReceiptSnapshotSchema.parse({
            schemaVersion: 1,
            amounts: {
                currency: 'ARS',
                subtotalMinor: PRICE,
                discounts: [
                    {
                        code: 'INSIGHTS',
                        discountKind: 'FIXED',
                        value: 400_000,
                        amountMinor: 400_000
                    }
                ],
                totalMinor: 2_600_000,
                totalSource: 'INSTALLMENT_PRICE'
            },
            plan: { planVersionId, slug: 'insights', name: 'Insights' },
            vertical: fixture.subscription.vertical,
            cycle: 'monthly',
            period: null
        });
        await fixture.db.transaction((tx) =>
            issueReceipt({
                tx,
                source: { kind: 'MANUAL_PAYMENT', manualPaymentId: fixture.manualPaymentId },
                payer: null,
                issuedAt: now,
                snapshot
            })
        );

        expect(await resolveOne(fixture.manualPaymentId)).toEqual({
            kind: 'KNOWN',
            amountMinor: 2_600_000,
            currency: 'ARS',
            source: 'RECEIPT'
        });
    });

    it('falls back to the price of the period when no receipt froze it', async () => {
        const fixture = await seed({ status: 'ACTIVE', installment: 'REGISTERED' });
        await fixture.db.insert(coveredPeriods).values({
            subscriptionId: fixture.subscription.id,
            periodStart,
            manualPaymentId: fixture.manualPaymentId,
            creditedAt: now
        });
        const expected = {
            kind: 'KNOWN',
            amountMinor: PRICE,
            currency: 'ARS',
            source: 'PERIOD_PRICE'
        };
        expect(await resolveOne(fixture.manualPaymentId)).toEqual(expected);

        // A receipt from before HOS-2687 has no snapshot, so it changes nothing.
        await fixture.db.insert(receipts).values({
            manualPaymentId: fixture.manualPaymentId,
            receiptNumber: 990_000_001,
            payerName: 'Insights payer',
            payerEmail: 'payer@example.test',
            issuedAt: now
        });
        expect(await resolveOne(fixture.manualPaymentId)).toEqual(expected);
    });

    it('is UNKNOWN, never zero, when nothing proves the amount', async () => {
        const priceless = await seed({ status: 'ACTIVE', installment: 'REGISTERED' });
        await priceless.db.insert(coveredPeriods).values({
            subscriptionId: priceless.subscription.id,
            periodStart,
            manualPaymentId: priceless.manualPaymentId,
            creditedAt: now
        });
        await removePrice(priceless.db, priceless.subscription);
        const uncovered = await seed({ status: 'ACTIVE', installment: 'REGISTERED' });

        expect(await resolveOne(priceless.manualPaymentId)).toEqual({ kind: 'UNKNOWN' });
        expect(await resolveOne(uncovered.manualPaymentId)).toEqual({ kind: 'UNKNOWN' });
    });
});

describe('AC-F7a-1.9: a loose transfer', () => {
    it('is IN_REVIEW as a duplicate and after a cancellation', async () => {
        const duplicate = await seed({ status: 'ACTIVE', installment: 'REGISTERED' });
        await duplicate.db.insert(coveredPeriods).values({
            subscriptionId: duplicate.subscription.id,
            periodStart,
            manualPaymentId: duplicate.manualPaymentId,
            creditedAt: now
        });
        const cancelled = await seed({ status: 'CANCELLED', installment: 'DECLARED_UNPAID' });

        const loose = [];
        for (const { actor, subscription } of [duplicate, cancelled])
            loose.push(
                await registerUnallocatedManualPayment(
                    { actor, subscriptionId: subscription.id },
                    { clock }
                )
            );

        expect(loose.map((row) => row.mark)).toEqual([
            'COBRO_DUPLICADO',
            'COBRO_POSTERIOR_A_LA_BAJA'
        ]);
        const amounts = await resolveManualPaymentAmounts({
            manualPaymentIds: [
                ...loose.map((row) => row.manualPaymentId),
                duplicate.manualPaymentId
            ],
            executor: duplicate.db
        });
        for (const row of loose)
            expect(amounts.get(row.manualPaymentId)).toEqual({ kind: 'IN_REVIEW' });
        // The installment it duplicates still counts.
        expect(amounts.get(duplicate.manualPaymentId)).toMatchObject({ kind: 'KNOWN' });
    });
});

describe('AC-F7a-1.10: an open or declared unpaid installment', () => {
    it.each([
        { at: 'signup', status: 'PENDING_AUTHORIZATION', installment: 'AWAITING' },
        { at: 'grace', status: 'GRACE_PERIOD', installment: 'AWAITING' },
        { at: 'declared unpaid', status: 'SUSPENDED', installment: 'DECLARED_UNPAID' }
    ] as const)('is EXPECTED with the amount the customer sees ($at)', async (input) => {
        const fixture = await seed(input);
        await seedInsightsPromo(fixture.db, {
            subscription: fixture.subscription,
            discountKind: 'PERCENTAGE',
            value: 10,
            remainingCharges: null
        });

        expect(await amountTheCustomerSees(fixture.db, fixture.subscription)).toBe(2_700_000);
        expect(await resolveOne(fixture.manualPaymentId)).toEqual({
            kind: 'EXPECTED',
            amountMinor: 2_700_000,
            currency: 'ARS'
        });
    });

    it('announces no amount for a period MP1 refuses to charge again', async () => {
        const fixture = await seed({ status: 'PENDING_AUTHORIZATION', installment: 'AWAITING' });
        const { db, subscription, actor } = fixture;
        await registerManualPayment(
            { actor, subscriptionId: subscription.id, manualPaymentId: fixture.manualPaymentId },
            { clock, afterActivation: async () => ({ touristVipCancelled: 0 }) }
        );
        const second = {
            actor,
            subscriptionId: subscription.id,
            manualPaymentId: await seedInstallment(db, {
                subscription,
                status: 'AWAITING',
                adminId: actor.id
            })
        };

        await expect(registerManualPayment(second, { clock })).rejects.toMatchObject({
            reason: 'MANUAL_PAYMENT_COVERAGE_CONFLICT'
        });
        const amounts = await resolveManualPaymentAmounts({
            manualPaymentIds: [fixture.manualPaymentId, second.manualPaymentId],
            executor: db
        });
        expect(amounts.get(fixture.manualPaymentId)).toMatchObject({
            kind: 'KNOWN',
            amountMinor: PRICE
        });
        expect(amounts.get(second.manualPaymentId)).toEqual({ kind: 'UNKNOWN' });

        // Once that coverage is released, MP1 accepts the charge and the amount comes back.
        await db
            .update(coveredPeriods)
            .set({ releasedAt: now })
            .where(eq(coveredPeriods.manualPaymentId, fixture.manualPaymentId));
        expect(await resolveOne(second.manualPaymentId)).toMatchObject({
            kind: 'EXPECTED',
            amountMinor: PRICE
        });
        await expect(registerManualPayment(second, { clock })).resolves.toMatchObject({
            outcome: 'REGISTERED'
        });
    });

    it('is UNKNOWN when its price is not known', async () => {
        const fixture = await seed({ status: 'GRACE_PERIOD', installment: 'AWAITING' });
        await removePrice(fixture.db, fixture.subscription);

        expect(await resolveOne(fixture.manualPaymentId)).toEqual({ kind: 'UNKNOWN' });
    });
});

it('has no entry for an id without a row, and asks nothing for an empty list', async () => {
    expect(await resolveOne(crypto.randomUUID())).toBeUndefined();
    expect((await resolveManualPaymentAmounts({ manualPaymentIds: [] })).size).toBe(0);
});

it('prices an agreement installment by its receipt, else by the version of its period', async () => {
    await withServiceTestTransaction(async (tx) => {
        const agreement = await seedAgreement({ tx, paymentMethod: 'MANUAL', amountMinor: 9000 });
        const installment = (periodStart: string, status: 'REGISTERED' | 'AWAITING') =>
            seedMoneyManualPayment(tx, {
                subscriptionId: agreement.payerId,
                registeredBy: agreement.userId,
                registeredAt: new Date(periodStart),
                periodStart: new Date(periodStart),
                status,
                covers: status === 'REGISTERED'
            });
        const receipted = await installment('2026-08-01T03:00:00.000Z', 'REGISTERED');
        const [payer] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, agreement.payerId));
        if (!payer) throw new Error('agreement payer missing');
        const period = new Date('2026-08-01T03:00:00.000Z');
        await issueReceipt({
            tx,
            source: { kind: 'MANUAL_PAYMENT', manualPaymentId: receipted },
            payer: null,
            issuedAt: period,
            snapshot: await buildManualReceiptSnapshot({
                tx,
                subscription: payer,
                priceAt: period,
                periodStart: period
            })
        });
        const old = await installment('2026-09-01T03:00:00.000Z', 'REGISTERED');
        await seedDecrease(tx, {
            payerId: agreement.payerId,
            versionId: agreement.versionId,
            amountMinor: 6000,
            activatedAt: new Date('2026-09-15T12:00:00.000Z')
        });
        const open = await installment('2026-10-01T03:00:00.000Z', 'AWAITING');

        const amounts = await resolveManualPaymentAmounts({
            manualPaymentIds: [receipted, old, open],
            executor: tx
        });

        expect(amounts.get(receipted)).toMatchObject({
            kind: 'KNOWN',
            amountMinor: 9000,
            source: 'RECEIPT'
        });
        expect(amounts.get(old)).toMatchObject({
            kind: 'KNOWN',
            amountMinor: 9000,
            source: 'PERIOD_PRICE'
        });
        expect(amounts.get(open)).toMatchObject({ kind: 'EXPECTED', amountMinor: 6000 });
    });
});
