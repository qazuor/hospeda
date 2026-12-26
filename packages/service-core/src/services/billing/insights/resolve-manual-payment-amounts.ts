import {
    and,
    asc,
    coveredPeriods,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNull,
    manualPayments,
    receipts,
    subscriptions
} from '@repo/db';
import { type ReceiptSnapshotAmounts, ReceiptSnapshotSchema } from '@repo/schemas';
import { createCutExpectedAmountPolicy } from '../reconciliation/sweep/comparisons/expected-amount.js';

/**
 * The amount of a manual payment, in centavos. Only `KNOWN` is money that came in:
 * - `KNOWN`: it covered a period; the amount is the receipt's frozen total or, without one,
 *   the price of that period.
 * - `EXPECTED`: the installment is open or declared unpaid; this is what it should bring in.
 * - `IN_REVIEW`: a transfer that covered nothing; nobody recorded how much it was.
 * - `UNKNOWN`: no amount can be shown, or another charge already covers the period and MP1
 *   refuses this installment. Never read it as zero.
 */
export type ManualAmount =
    | {
          readonly kind: 'KNOWN';
          readonly amountMinor: number;
          readonly currency: 'ARS';
          readonly source: 'RECEIPT' | 'PERIOD_PRICE';
      }
    | { readonly kind: 'EXPECTED'; readonly amountMinor: number; readonly currency: 'ARS' }
    | { readonly kind: 'UNKNOWN' }
    | { readonly kind: 'IN_REVIEW' };

const UNKNOWN: ManualAmount = { kind: 'UNKNOWN' };

/** Reads the frozen amounts of each payment's receipt; the first receipt issued wins. */
async function readFrozenAmounts(input: {
    readonly manualPaymentIds: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlyMap<string, ReceiptSnapshotAmounts>> {
    const rows = await input.db
        .select({
            manualPaymentId: receipts.manualPaymentId,
            dataSnapshot: receipts.dataSnapshot
        })
        .from(receipts)
        .where(inArray(receipts.manualPaymentId, [...input.manualPaymentIds]))
        .orderBy(asc(receipts.issuedAt), asc(receipts.receiptNumber));
    const amounts = new Map<string, ReceiptSnapshotAmounts>();
    for (const { manualPaymentId, dataSnapshot } of rows) {
        if (!manualPaymentId || amounts.has(manualPaymentId)) continue;
        const snapshot = ReceiptSnapshotSchema.safeParse(dataSnapshot);
        if (snapshot.success && snapshot.data.amounts)
            amounts.set(manualPaymentId, snapshot.data.amounts);
    }
    return amounts;
}

/**
 * The payments whose subscription already has an open coverage of the same period. It is the
 * condition that makes MP1 answer `MANUAL_PAYMENT_COVERAGE_CONFLICT`
 * (`register-manual-payment.service.ts`), whatever paid for that period.
 */
async function readCoveredByAnother(input: {
    readonly manualPaymentIds: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlySet<string>> {
    const rows = await input.db
        .select({ id: manualPayments.id })
        .from(manualPayments)
        .innerJoin(
            coveredPeriods,
            and(
                eq(coveredPeriods.subscriptionId, manualPayments.subscriptionId),
                eq(coveredPeriods.periodStart, manualPayments.periodStart),
                isNull(coveredPeriods.releasedAt)
            )
        )
        .where(inArray(manualPayments.id, [...input.manualPaymentIds]));
    return new Set(rows.map((row) => row.id));
}

/**
 * HOS-3707 (AC-F7a-1.7/1.9/1.10): resolves the amount of manual payments, which the table does
 * not store. It only reads.
 *
 * A payment counts as allocated when a `covered_period` names it, even one released later.
 * An unallocated transfer never takes the price of its period: that price does not prove how
 * much was transferred. An open installment gets the same amount its customer sees
 * (`read-own-manual-installments.ts`), and income must not add it. When its period is already
 * covered nothing more can be charged for it, so it gets no amount.
 *
 * @param input - The manual payment ids and an optional transaction.
 * @returns One entry per payment that exists; an id with no row has no entry.
 */
export async function resolveManualPaymentAmounts(input: {
    readonly manualPaymentIds: readonly string[];
    readonly executor?: DrizzleClient;
}): Promise<ReadonlyMap<string, ManualAmount>> {
    const amounts = new Map<string, ManualAmount>();
    const manualPaymentIds = [...new Set(input.manualPaymentIds)];
    if (manualPaymentIds.length === 0) return amounts;
    const db = input.executor ?? getDb();

    const rows = await db
        .select({
            id: manualPayments.id,
            entry: manualPayments.entry,
            status: manualPayments.status,
            periodStart: manualPayments.periodStart,
            subscription: {
                id: subscriptions.id,
                class: subscriptions.class,
                planVersionId: subscriptions.planVersionId,
                billingOptionId: subscriptions.billingOptionId
            }
        })
        .from(manualPayments)
        .innerJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
        .where(inArray(manualPayments.id, manualPaymentIds));
    const covered = await db
        .select({ manualPaymentId: coveredPeriods.manualPaymentId })
        .from(coveredPeriods)
        .where(inArray(coveredPeriods.manualPaymentId, manualPaymentIds));
    const allocatedIds = new Set(covered.map((row) => row.manualPaymentId));
    const coveredIds = await readCoveredByAnother({ manualPaymentIds, db });
    const frozen = await readFrozenAmounts({ manualPaymentIds, db });
    const policy = createCutExpectedAmountPolicy({ executor: db });

    for (const row of rows) {
        const allocated = allocatedIds.has(row.id);
        if (!allocated && row.entry === 'UNALLOCATED') {
            amounts.set(row.id, { kind: 'IN_REVIEW' });
            continue;
        }
        // A registered installment always covers a period; one that does not is unexplained.
        if (!allocated && row.status !== 'AWAITING' && row.status !== 'DECLARED_UNPAID') {
            amounts.set(row.id, UNKNOWN);
            continue;
        }
        if (!allocated && coveredIds.has(row.id)) {
            amounts.set(row.id, UNKNOWN);
            continue;
        }
        const receipt = allocated ? frozen.get(row.id) : undefined;
        if (receipt) {
            amounts.set(
                row.id,
                receipt.currency === 'ARS'
                    ? {
                          kind: 'KNOWN',
                          amountMinor: receipt.totalMinor,
                          currency: 'ARS',
                          source: 'RECEIPT'
                      }
                    : UNKNOWN
            );
            continue;
        }
        const expected = await policy.expectedAmount({
            subscription: row.subscription,
            purpose: { kind: 'PERIOD', chargeCreatedAt: row.periodStart }
        });
        if (expected.kind === 'NOT_COMPARABLE' || expected.currency !== 'ARS') {
            amounts.set(row.id, UNKNOWN);
            continue;
        }
        const { amountMinor } = expected;
        amounts.set(
            row.id,
            allocated
                ? { kind: 'KNOWN', amountMinor, currency: 'ARS', source: 'PERIOD_PRICE' }
                : { kind: 'EXPECTED', amountMinor, currency: 'ARS' }
        );
    }
    return amounts;
}
