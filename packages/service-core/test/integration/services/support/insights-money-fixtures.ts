/**
 * Rows behind the money readers of the panel (HOS-3711): payments, their receipts and covered
 * periods, refunds and marks. Everything is written through the client it receives.
 */
import {
    addonProducts,
    courtesyGrants,
    coveredPeriods,
    type DrizzleClient,
    eq,
    manualPayments,
    payments,
    reconciliationMarkPayments,
    reconciliationMarks,
    refunds,
    subscriptionPauses,
    users
} from '@repo/db';
import { issueReceipt } from '../../../../src/services/billing/payment/issue-receipt.js';
import { seedComplement, seedOrphanInstance } from './addon-orphan-fixtures.js';
import { seedCoverageUser } from './coverage-fixtures.js';

type Subject =
    | { readonly subscriptionId: string; readonly addonInstanceId?: never }
    | { readonly addonInstanceId: string; readonly subscriptionId?: never };

/** Marks an account as one of the team's. */
export async function makeInternal(tx: DrizzleClient, userId: string): Promise<void> {
    await tx.update(users).set({ isInternalAccount: true }).where(eq(users.id, userId));
}

/**
 * Turns every account committed so far into a team one, inside a transaction that rolls back, so
 * a total counts only what the test seeds: files of one worker share their database.
 */
export async function hideCommittedAccounts(tx: DrizzleClient): Promise<void> {
    await tx.update(users).set({ isInternalAccount: true });
}

/** A one-time add-on purchase and its owner. */
export async function seedOneTimeInstance(
    tx: DrizzleClient
): Promise<{ readonly userId: string; readonly instanceId: string }> {
    const { userId } = await seedCoverageUser(tx);
    const { instanceId } = await seedOrphanInstance(tx, {
        ownerId: userId,
        scopeType: 'USER',
        compatibleVerticals: ['accommodation'],
        status: 'ACTIVE',
        chargeKind: 'UNA_VEZ'
    });
    return { userId, instanceId };
}

/** A recurring add-on: its complement subscription, priced by the product behind it. */
export async function seedRecurringAddon(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical?: string;
        readonly status?: string;
        readonly price: number;
        readonly cycle?: 'monthly' | 'quarterly' | 'semiannual' | 'annual';
    }
): Promise<string> {
    const vertical = input.vertical ?? 'accommodation';
    const { subscriptionId } = await seedComplement(tx, {
        userId: input.userId,
        vertical,
        status: input.status ?? 'ACTIVE',
        withLink: false
    });
    const { productId } = await seedOrphanInstance(tx, {
        ownerId: input.userId,
        scopeType: 'USER',
        compatibleVerticals: [vertical],
        status: 'ACTIVE',
        complementSubscriptionId: subscriptionId,
        cycle: input.cycle
    });
    await tx
        .update(addonProducts)
        .set({ price: input.price })
        .where(eq(addonProducts.id, productId));
    return subscriptionId;
}

/**
 * A temporary courtesy over a subscription, with the pause it opens. A balance means it already
 * stopped running.
 */
export async function seedCourtesy(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly subscriptionId: string;
        readonly endsAt: Date;
        readonly balanceMonths?: number;
    }
): Promise<void> {
    const startsAt = new Date(input.endsAt.getTime() - 60 * 86_400_000);
    await tx.insert(courtesyGrants).values({
        beneficiaryUserId: input.userId,
        grantedBy: input.userId,
        subscriptionId: input.subscriptionId,
        months: 2,
        startsAt,
        endsAt: input.endsAt,
        reason: 'fixture',
        balanceMonths: input.balanceMonths ?? null
    });
    await tx.insert(subscriptionPauses).values({
        subscriptionId: input.subscriptionId,
        reason: 'COURTESY',
        requestedMonths: 2,
        startsAt,
        expectedEndAt: input.endsAt,
        actualEndAt: input.balanceMonths === undefined ? null : startsAt
    });
}

/** A provider payment, with a receipt and a covered period when their instants are given. */
export async function seedMoneyPayment(
    tx: DrizzleClient,
    input: Subject & {
        readonly amount?: number;
        readonly status?: string;
        readonly factAt?: Date;
        readonly receiptAt?: Date;
        readonly coveredAt?: Date;
    }
): Promise<string> {
    const factAt = input.factAt ?? new Date('2026-04-10T15:00:00.000Z');
    const [payment] = await tx
        .insert(payments)
        .values({
            subscriptionId: input.subscriptionId ?? null,
            addonInstanceId: input.addonInstanceId ?? null,
            amount: input.amount ?? 1_000_000,
            currency: 'ARS',
            status: input.status ?? 'SUCCEEDED',
            provider: 'fake',
            providerFactId: `insights-${crypto.randomUUID()}`,
            factAt
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('insights payment missing');
    if (input.receiptAt)
        await issueReceipt({
            tx,
            source: { kind: 'PAYMENT', paymentId: payment.id },
            payer: null,
            issuedAt: input.receiptAt
        });
    if (input.coveredAt && input.subscriptionId)
        await tx.insert(coveredPeriods).values({
            subscriptionId: input.subscriptionId,
            periodStart: factAt,
            paymentId: payment.id,
            creditedAt: input.coveredAt
        });
    return payment.id;
}

/** A manual payment; `covers` leaves its covered period, as MP1 does. */
export async function seedMoneyManualPayment(
    tx: DrizzleClient,
    input: {
        readonly subscriptionId: string;
        readonly registeredBy: string;
        readonly status?: 'AWAITING' | 'REGISTERED' | 'DECLARED_UNPAID';
        readonly entry?: 'INSTALLMENT' | 'UNALLOCATED';
        readonly registeredAt: Date;
        readonly periodStart?: Date;
        readonly createdAt?: Date;
        readonly covers: boolean;
    }
): Promise<string> {
    const registered = (input.status ?? 'REGISTERED') === 'REGISTERED';
    const periodStart = input.periodStart ?? new Date('2026-04-01T12:00:00.000Z');
    const [row] = await tx
        .insert(manualPayments)
        .values({
            subscriptionId: input.subscriptionId,
            periodStart,
            status: input.status ?? 'REGISTERED',
            entry: input.entry ?? 'INSTALLMENT',
            createdAt: input.createdAt,
            registeredBy: registered ? input.registeredBy : null,
            registeredAt: registered ? input.registeredAt : null
        })
        .returning({ id: manualPayments.id });
    if (!row) throw new Error('insights manual payment missing');
    if (input.covers)
        await tx.insert(coveredPeriods).values({
            subscriptionId: input.subscriptionId,
            periodStart,
            manualPaymentId: row.id,
            creditedAt: input.registeredAt
        });
    return row.id;
}

/** An executed refund, of a provider payment or of a manual one. */
export async function seedMoneyRefund(
    tx: DrizzleClient,
    input: {
        readonly paymentId?: string;
        readonly manualPaymentId?: string;
        readonly amount: number;
        readonly executedAt: Date;
        readonly createdAt?: Date;
        readonly version?: number;
    }
): Promise<string> {
    const [row] = await tx
        .insert(refunds)
        .values({
            paymentId: input.paymentId ?? null,
            manualPaymentId: input.manualPaymentId ?? null,
            amount: input.amount,
            reason: 'WITHDRAWAL',
            status: 'EXECUTED',
            executedVia: 'PROVIDER',
            executedAt: input.executedAt,
            createdAt: input.createdAt ?? new Date(input.executedAt.getTime() - 3_600_000),
            version: input.version ?? 3
        })
        .returning({ id: refunds.id });
    if (!row) throw new Error('insights refund missing');
    return row.id;
}

/** A mark holding a payment, lifted when asked. */
export async function seedMoneyMark(
    tx: DrizzleClient,
    input: Subject & {
        readonly reason: 'COBRO_DUPLICADO' | 'CONTRACARGO';
        readonly paymentId: string;
        readonly hungAt: Date;
        readonly lifted?: {
            readonly at: Date;
            readonly by: string;
            readonly outcome: 'UPHELD' | 'REVERSED' | null;
        };
    }
): Promise<string> {
    const [mark] = await tx
        .insert(reconciliationMarks)
        .values({
            subscriptionId: input.subscriptionId ?? null,
            addonInstanceId: input.addonInstanceId ?? null,
            reason: input.reason,
            placedAt: input.hungAt,
            liftedAt: input.lifted?.at ?? null,
            liftedBy: input.lifted?.by ?? null,
            chargebackOutcome: input.lifted?.outcome ?? null
        })
        .returning({ id: reconciliationMarks.id });
    if (!mark) throw new Error('insights mark missing');
    await tx.insert(reconciliationMarkPayments).values({
        markId: mark.id,
        paymentId: input.paymentId,
        hungAt: input.hungAt
    });
    return mark.id;
}
