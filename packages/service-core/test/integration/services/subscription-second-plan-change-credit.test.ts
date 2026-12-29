/**
 * HOS-4489, AC-14.9: a plan change requested while the subscription still lives on the credit
 * of the previous change carries the paid value nobody used. S1, S2, S17 and S18 are real; only
 * the provider is a fake.
 */
import { coveredPeriods, eq, payments, providerLinks, subscriptions } from '@repo/db';
import type { BillingCycle } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service';
import { cancelSuccessionPredecessor } from '../../../src/services/billing/subscription/cancel-succession-predecessor.service';
import { providerLinkCancellationSeen } from '../../../src/services/billing/subscription/provider-link-cancellation-seen';
import { requestPlanChange } from '../../../src/services/billing/subscription/request-plan-change.service';
import { readSuccessorCredit } from '../../../src/services/billing/subscription/request-plan-change-support';
import { readS11ServiceEndFacts } from '../../../src/services/billing/subscription/s11-service-end';
import { createSuccessionCloser } from '../../../src/services/billing/subscription/succession-closer.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    seedAdditionalPlanChangeTarget,
    seedCoveredPayment,
    seedPlanChange
} from './support/plan-change-fixtures';
import { ensureBillingDeadlineVersion1, successionClock } from './support/succession-fixtures';

afterAll(closeServiceTestPool);
beforeAll(ensureBillingDeadlineVersion1);
afterEach(() => vi.restoreAllMocks());

const NO_CREDIT = { creditDays: 0, unusedMinor: 0 };
const at = (day: string): Date => new Date(`${day}T13:00:00.000Z`);

const readRow = async (id: string) => {
    const [found] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, id));
    if (!found) throw new Error('Subscription missing');
    return found;
};

/**
 * Seeds A (monthly or annual, paid from `periodStart`) and returns the two customer gestures:
 * asking for a change and completing its checkout.
 */
async function seedPaidCustomer(input: {
    readonly paidMinor: number;
    readonly sourceCycle?: BillingCycle;
    readonly periodStart?: Date;
}) {
    const seeded = await seedPlanChange({
        rankRelation: 'LOWER',
        sourceCycle: input.sourceCycle
    });
    const { ports, verticals, fake } = seeded;
    const { payment } = await seedCoveredPayment({
        subscriptionId: seeded.predecessor.id,
        amountMinor: input.paidMinor
    });
    if (input.periodStart)
        await getServiceTestDb()
            .update(coveredPeriods)
            .set({ periodStart: input.periodStart })
            .where(eq(coveredPeriods.paymentId, payment.id));

    /** Requests an upgrade of `fromId` to a new monthly plan at `amountMinor`. */
    const requestChange = async (change: {
        readonly fromId: string;
        readonly amountMinor: number;
        readonly on: Date;
    }) => {
        vi.spyOn(successionClock, 'now').mockReturnValue(change.on);
        const from = await readRow(change.fromId);
        const target = await seedAdditionalPlanChangeTarget({
            planVersionId: seeded.targetPlanVersionId,
            amountMinor: change.amountMinor
        });
        verticals.setPlanPolicy({
            planVersionId: target.planVersionId,
            policy: { graceDays: 10, allowsPause: false, current: true, sellable: true }
        });
        verticals.setChangeDirection({
            fromPlanVersionId: from.planVersionId ?? '',
            toPlanVersionId: target.planVersionId,
            direction: 'UP'
        });
        const result = await requestPlanChange(
            {
                ...seeded.input,
                subscriptionId: change.fromId,
                billingOptionId: target.billingOptionId
            },
            ports
        );
        if (result.path !== 'SUCCESSION') throw new Error(`Expected SUCCESSION: ${result.path}`);
        // `created_at` is the database clock; the frozen test clock is the birth instant.
        await getServiceTestDb()
            .update(subscriptions)
            .set({ createdAt: change.on })
            .where(eq(subscriptions.id, result.subscriptionId));
        return result;
    };

    /** Authorizes a pending successor: real S2, then real S17 and S18. */
    const completeCheckout = async (successorId: string): Promise<void> => {
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, successorId));
        if (!link) throw new Error('Successor has no provider link');
        await fake.approve({ authorizationId: link.providerId });
        const successionCloser = createSuccessionCloser({ clock: successionClock });
        const activated = await activateSubscription(successorId, { ...ports, successionCloser });
        expect(activated.activated).toBe(true);
        const settled = await cancelSuccessionPredecessor(
            { successorSubscriptionId: successorId },
            { ...ports, successionCloser, cancellationSeen: providerLinkCancellationSeen }
        );
        expect(settled.outcome).toBe('CANCELLED');
    };

    return { aId: seeded.predecessor.id, payment, requestChange, completeCheckout };
}

/** A at ARS 2,500, paid Oct 1 to Nov 1, already moved on Oct 11 to B at ARS 5,000. */
async function seedCustomerOnCredit(input: { readonly paidMinor?: number } = {}) {
    const customer = await seedPaidCustomer({ paidMinor: input.paidMinor ?? 250000 });
    const first = await customer.requestChange({
        fromId: customer.aId,
        amountMinor: 500000,
        on: at('2026-10-11')
    });
    await customer.completeCheckout(first.subscriptionId);
    return { ...customer, first, bId: first.subscriptionId };
}

/** Reads the credit a monthly ARS 6,000 successor would get. */
const creditFor = (input: { readonly subscriptionId: string; readonly now: Date }) =>
    readSuccessorCredit({ ...input, targetAmountMinor: 600000, targetCycle: 'monthly' });

describe('plan change before the first successor is charged (HOS-4489, AC-14.9)', () => {
    it('carries the unused paid value of A through B into C', async () => {
        const { aId, bId, first, requestChange } = await seedCustomerOnCredit();
        expect(first.creditDays).toBe(11);
        expect(first.firstChargeAt).toEqual(at('2026-10-22'));
        expect(await readRow(aId)).toMatchObject({ status: 'CANCELLED', succeededById: bId });
        const b = await readRow(bId);
        expect(b).toMatchObject({ status: 'ACTIVE', succeedsId: null });
        // S11 already reads those days as paid service (DEC-SUB-009).
        const s11 = await getServiceTestDb().transaction((tx) =>
            readS11ServiceEndFacts({ tx, subscription: b })
        );
        expect(s11.creditEndsAt).toEqual(at('2026-10-22'));

        const second = await requestChange({
            fromId: bId,
            amountMinor: 600000,
            on: at('2026-10-12')
        });

        // 250000 * 21/31 * 10/11 = 153959 unused, at 600000/31 a day: ceil(7.95).
        expect.soft(second.creditDays).toBe(8);
        expect.soft(second.firstChargeAt).toEqual(at('2026-10-20'));
    });

    it('carries the value once per hop across three changes in a row', async () => {
        const { bId, requestChange, completeCheckout } = await seedCustomerOnCredit();
        const second = await requestChange({
            fromId: bId,
            amountMinor: 600000,
            on: at('2026-10-12')
        });
        await completeCheckout(second.subscriptionId);

        const third = await requestChange({
            fromId: second.subscriptionId,
            amountMinor: 750000,
            on: at('2026-10-13')
        });

        // 250000 * 21/31 * 10/11 * 7/8 = 134715 unused, at 750000/31 a day: ceil(5.57).
        // Reading A's period directly on Oct 13 would give 7.
        expect(third.creditDays).toBe(6);
        expect(third.firstChargeAt).toEqual(at('2026-10-19'));
    });

    it('carries an annual payment through two monthly plans', async () => {
        const { aId, requestChange, completeCheckout } = await seedPaidCustomer({
            paidMinor: 12000000,
            sourceCycle: 'annual',
            periodStart: at('2026-09-11')
        });
        const first = await requestChange({
            fromId: aId,
            amountMinor: 2000000,
            on: at('2026-10-11')
        });
        expect(first.creditDays).toBe(171);
        await completeCheckout(first.subscriptionId);

        const second = await requestChange({
            fromId: first.subscriptionId,
            amountMinor: 2500000,
            on: at('2026-10-12')
        });

        // 12000000 * 335/365 * 170/171, at 2500000/31 a day: ceil(135.8).
        expect(second.creditDays).toBe(136);
        expect(second.firstChargeAt).toEqual(new Date('2027-02-25T13:00:00.000Z'));
    });

    it('does not consume credit for a successor abandoned at checkout', async () => {
        const { aId, bId, requestChange } = await seedCustomerOnCredit();
        const abandoned = await requestChange({
            fromId: bId,
            amountMinor: 900000,
            on: at('2026-10-12')
        });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, abandoned.subscriptionId));

        const second = await requestChange({
            fromId: bId,
            amountMinor: 600000,
            on: at('2026-10-12')
        });

        expect(second.creditDays).toBe(8);
        expect((await readRow(aId)).succeededById).toBe(bId);
    });

    it('computes from A alone when the first successor was the abandoned one', async () => {
        const { aId, requestChange } = await seedPaidCustomer({ paidMinor: 250000 });
        const before = await creditFor({ subscriptionId: aId, now: at('2026-10-12') });
        const abandoned = await requestChange({
            fromId: aId,
            amountMinor: 500000,
            on: at('2026-10-11')
        });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, abandoned.subscriptionId));

        const after = await creditFor({ subscriptionId: aId, now: at('2026-10-12') });

        // 250000 * 20/31 at 600000/31 a day: ceil(8.33).
        expect(before).toEqual({ creditDays: 9, unusedMinor: 161291 });
        expect(after).toEqual(before);
    });
});

describe('readSuccessorCredit along the succession chain (HOS-4489)', () => {
    /** Credits a charge on a subscription for a period that starts on `periodStart`. */
    const credit = async (input: { readonly subscriptionId: string; readonly start: Date }) => {
        const { payment } = await seedCoveredPayment({
            subscriptionId: input.subscriptionId,
            amountMinor: 500000
        });
        await getServiceTestDb()
            .update(coveredPeriods)
            .set({ periodStart: input.start })
            .where(eq(coveredPeriods.paymentId, payment.id));
        return payment;
    };

    it('uses only the own paid period once the subscription was charged', async () => {
        const { bId } = await seedCustomerOnCredit();
        // Charged early on purpose: the carried value must not be added on top.
        await credit({ subscriptionId: bId, start: at('2026-10-12') });

        const result = await creditFor({ subscriptionId: bId, now: at('2026-10-12') });

        // 500000 at 600000/31 a day: ceil(25.83).
        expect(result).toEqual({ creditDays: 26, unusedMinor: 500000 });
    });

    it('does not fall back to the chain after the own charge was refunded', async () => {
        const { bId } = await seedCustomerOnCredit();
        const payment = await credit({ subscriptionId: bId, start: at('2026-10-12') });
        await getServiceTestDb()
            .update(coveredPeriods)
            .set({ releasedAt: at('2026-10-13') })
            .where(eq(coveredPeriods.paymentId, payment.id));

        expect(await creditFor({ subscriptionId: bId, now: at('2026-10-13') })).toEqual(NO_CREDIT);
    });

    it('returns zero once the credit is exhausted', async () => {
        const { bId } = await seedCustomerOnCredit();

        expect((await creditFor({ subscriptionId: bId, now: at('2026-10-21') })).creditDays).toBe(
            1
        );
        expect(await creditFor({ subscriptionId: bId, now: at('2026-10-22') })).toEqual(NO_CREDIT);
        expect(await creditFor({ subscriptionId: bId, now: at('2026-11-30') })).toEqual(NO_CREDIT);
    });

    it('never turns the unpaid days of the checkout window into credit', async () => {
        // 30000 * 21/31 buys ceil(1.26) = 2 days of B, whose first charge is on day 4.
        const { bId, first } = await seedCustomerOnCredit({ paidMinor: 30000 });
        expect(first.creditDays).toBe(2);
        expect(first.firstChargeAt).toEqual(at('2026-10-15'));

        const dayOne = await creditFor({ subscriptionId: bId, now: at('2026-10-12') });
        const dayThree = await creditFor({ subscriptionId: bId, now: at('2026-10-14') });

        expect(dayOne).toEqual({ creditDays: 1, unusedMinor: 10162 });
        expect(dayThree).toEqual(NO_CREDIT);
    });

    it('carries nothing when the payment of A was refunded', async () => {
        const { bId, payment } = await seedCustomerOnCredit();
        await getServiceTestDb()
            .update(coveredPeriods)
            .set({ releasedAt: at('2026-10-12') })
            .where(eq(coveredPeriods.paymentId, payment.id));

        expect(await creditFor({ subscriptionId: bId, now: at('2026-10-12') })).toEqual(NO_CREDIT);
    });

    it('carries nothing into a successor born from a SUSPENDED predecessor', async () => {
        const { bId } = await seedCustomerOnCredit();
        // That successor charges on authorization, so it never received a credit (D8).
        await getServiceTestDb()
            .update(subscriptions)
            .set({ firstChargeAt: at('2026-10-11') })
            .where(eq(subscriptions.id, bId));

        expect(await creditFor({ subscriptionId: bId, now: at('2026-10-12') })).toEqual(NO_CREDIT);
    });

    it('ignores a charge of B that entered after C was born', async () => {
        const { bId, requestChange, completeCheckout } = await seedCustomerOnCredit();
        const second = await requestChange({
            fromId: bId,
            amountMinor: 600000,
            on: at('2026-10-12')
        });
        await completeCheckout(second.subscriptionId);
        const input = { subscriptionId: second.subscriptionId, now: at('2026-10-13') };
        const before = await creditFor(input);

        await credit({ subscriptionId: bId, start: at('2026-10-13') });

        expect(before).toEqual({ creditDays: 7, unusedMinor: 134715 });
        expect(await creditFor(input)).toEqual(before);
    });

    it('rejects a succession chain with a cycle', async () => {
        const { aId, bId } = await seedCustomerOnCredit();
        const db = getServiceTestDb();
        await db.delete(coveredPeriods).where(eq(coveredPeriods.subscriptionId, aId));
        await db.delete(payments).where(eq(payments.subscriptionId, aId));
        await db
            .update(subscriptions)
            .set({
                firstChargeAt: at('2026-10-22'),
                authorizationWindowEndsAt: at('2026-10-14')
            })
            .where(eq(subscriptions.id, aId));
        await db
            .update(subscriptions)
            .set({ succeededById: aId, succeededAt: at('2026-10-12') })
            .where(eq(subscriptions.id, bId));

        await expect(creditFor({ subscriptionId: bId, now: at('2026-10-12') })).rejects.toThrow(
            /cycle/
        );
    });
});
