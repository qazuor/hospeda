import {
    coveredPeriods,
    eq,
    manualPayments,
    payments,
    referralPrograms,
    referrals,
    refunds,
    type SelectReferral,
    subscriptions,
    users
} from '@repo/db';
import { creditPayment } from '../../../../src/services/billing/payment/credit-payment.service.js';
import { getServiceTestDb } from '../helpers.js';
import type { paymentFixture } from './payment-fixtures.js';

/** A payment fixture (user + active PRINCIPAL subscription + fake provider + clock). */
export type Fixture = Awaited<ReturnType<typeof paymentFixture>>;

/** One day in milliseconds. */
export const DAY_MS = 86_400_000;

/**
 * Writes the singleton `referral_program` row with the given hold (HOS-3055 seed
 * values otherwise). Each integration worker owns its database, so this never
 * races another file.
 */
export async function setReferralProgram(input: { readonly holdDays: number }): Promise<void> {
    await getServiceTestDb()
        .insert(referralPrograms)
        .values({
            id: 1,
            rewardMonths: 1,
            holdDays: input.holdDays,
            annualCapMonths: 6,
            cookieDays: 30,
            enabled: true
        })
        .onConflictDoUpdate({ target: referralPrograms.id, set: { holdDays: input.holdDays } });
}

/** Inserts a plain active user and returns its id. */
export async function insertUser(label: string): Promise<string> {
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `${label}-${crypto.randomUUID()}@example.test`,
            displayName: label,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('user missing');
    return user.id;
}

/** Gives the fixture's user a `SIGNED_UP` referral from a fresh referrer. */
export async function referRefereeOf(fixture: Fixture): Promise<string> {
    const referrerUserId = await insertUser('referrer');
    const [referral] = await getServiceTestDb()
        .insert(referrals)
        .values({
            referrerUserId,
            refereeUserId: fixture.user.id,
            code: 'ABCD2345',
            status: 'SIGNED_UP'
        })
        .returning({ id: referrals.id });
    if (!referral) throw new Error('referral missing');
    return referral.id;
}

/** Inserts a `PENDING` provider payment on the fixture's subscription. */
export async function pendingPayment(fixture: Fixture): Promise<string> {
    const [payment] = await getServiceTestDb()
        .insert(payments)
        .values({
            subscriptionId: fixture.started.subscriptionId,
            amount: 250000,
            currency: 'ARS',
            status: 'PENDING',
            provider: fixture.link.provider,
            providerFactId: `referral-${crypto.randomUUID()}`,
            factAt: fixture.clock.now()
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('payment missing');
    return payment.id;
}

/** P1 over one payment with the fixture's clock and no other port. */
export async function credit(fixture: Fixture, paymentId: string) {
    return creditPayment(
        { paymentId, chargeCreatedAt: fixture.clock.now() },
        { clock: fixture.clock }
    );
}

/** Reads one referral row. */
export async function readReferral(referralId: string): Promise<SelectReferral> {
    const [row] = await getServiceTestDb()
        .select()
        .from(referrals)
        .where(eq(referrals.id, referralId));
    if (!row) throw new Error('referral row missing');
    return row;
}

/** Inserts an `EXECUTED` external refund of the payment, effective at `executedAt`. */
export async function executedRefund(
    paymentId: string,
    amount: number,
    executedAt: Date
): Promise<string> {
    const [refund] = await getServiceTestDb()
        .insert(refunds)
        .values({
            paymentId,
            amount,
            reason: 'CUSTOMER_REQUEST',
            status: 'EXECUTED',
            executedVia: 'EXTERNAL',
            executedAt
        })
        .returning({ id: refunds.id });
    if (!refund) throw new Error('refund missing');
    return refund.id;
}

const EARLIER = new Date('2025-01-01T00:00:00.000Z');

/**
 * A cancelled PRINCIPAL subscription of the same user, created before the
 * charged one: never charged (`ABANDONED`), paid by provider payment, or paid
 * by a registered manual payment (bank transfer).
 */
export async function earlierSubscription(
    fixture: Fixture,
    options: { readonly paidBy: 'NONE' | 'PROVIDER' | 'MANUAL' }
): Promise<void> {
    const [current] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, fixture.started.subscriptionId));
    if (!current) throw new Error('current subscription missing');
    const [earlier] = await getServiceTestDb()
        .insert(subscriptions)
        .values({
            userId: fixture.user.id,
            vertical: current.vertical,
            planVersionId: current.planVersionId,
            billingOptionId: current.billingOptionId,
            paymentMethod: options.paidBy === 'MANUAL' ? 'MANUAL' : 'CARD',
            status: options.paidBy === 'NONE' ? 'ABANDONED' : 'CANCELLED',
            class: 'PRINCIPAL',
            createdAt: EARLIER
        })
        .returning({ id: subscriptions.id });
    if (!earlier) throw new Error('earlier subscription missing');
    if (options.paidBy === 'NONE') return;
    const period = {
        subscriptionId: earlier.id,
        periodStart: EARLIER,
        creditedAt: EARLIER,
        releasedAt: new Date('2025-02-01T00:00:00.000Z')
    };
    if (options.paidBy === 'MANUAL') {
        const [manual] = await getServiceTestDb()
            .insert(manualPayments)
            .values({
                subscriptionId: earlier.id,
                periodStart: EARLIER,
                status: 'REGISTERED',
                registeredBy: fixture.user.id,
                registeredAt: EARLIER
            })
            .returning({ id: manualPayments.id });
        if (!manual) throw new Error('earlier manual payment missing');
        await getServiceTestDb()
            .insert(coveredPeriods)
            .values({ ...period, manualPaymentId: manual.id });
        return;
    }
    const [payment] = await getServiceTestDb()
        .insert(payments)
        .values({
            subscriptionId: earlier.id,
            amount: 250000,
            currency: 'ARS',
            status: 'SUCCEEDED',
            provider: fixture.link.provider,
            providerFactId: `earlier-${crypto.randomUUID()}`,
            factAt: EARLIER
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('earlier payment missing');
    await getServiceTestDb()
        .insert(coveredPeriods)
        .values({ ...period, paymentId: payment.id });
}

/**
 * A credited provider charge on a NON-first subscription of the fixture's user,
 * credited at `creditedAt`: an add-on (`COMPLEMENTO`) or a cancelled PRINCIPAL.
 */
export async function creditedChargeOn(
    fixture: Fixture,
    options: { readonly subscriptionClass: 'COMPLEMENTO' | 'PRINCIPAL'; readonly creditedAt: Date }
): Promise<void> {
    const [current] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, fixture.started.subscriptionId));
    if (!current) throw new Error('current subscription missing');
    const principal = options.subscriptionClass === 'PRINCIPAL';
    const [other] = await getServiceTestDb()
        .insert(subscriptions)
        .values({
            userId: fixture.user.id,
            vertical: current.vertical,
            planVersionId: principal ? current.planVersionId : null,
            billingOptionId: principal ? current.billingOptionId : null,
            paymentMethod: 'CARD',
            status: principal ? 'CANCELLED' : 'ACTIVE',
            class: options.subscriptionClass
        })
        .returning({ id: subscriptions.id });
    if (!other) throw new Error('other subscription missing');
    const [payment] = await getServiceTestDb()
        .insert(payments)
        .values({
            subscriptionId: other.id,
            amount: 5000,
            currency: 'ARS',
            status: 'SUCCEEDED',
            provider: fixture.link.provider,
            providerFactId: `other-${crypto.randomUUID()}`,
            factAt: options.creditedAt
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('other payment missing');
    await getServiceTestDb().insert(coveredPeriods).values({
        subscriptionId: other.id,
        periodStart: options.creditedAt,
        paymentId: payment.id,
        creditedAt: options.creditedAt
    });
}
