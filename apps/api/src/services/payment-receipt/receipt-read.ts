/**
 * Reads the receipts an account owns (HOS-2566).
 *
 * ---
 * WHO OWNS A RECEIPT
 *
 * A `receipt` row carries no owner column. Its owner is the owner of the thing
 * it was issued for, and there are three such things:
 *
 *   1. an automatic payment of a subscription  -> `subscription.user_id`
 *   2. a manual payment of a subscription      -> `subscription.user_id`
 *   3. an automatic payment of an add-on       -> `addon_instance.owner_id`
 *
 * Every function here resolves the owner through those three paths and filters
 * by it IN THE QUERY, so a receipt that is somebody else's is indistinguishable
 * from one that does not exist: both come back `null`, and the route answers the
 * same 404 for both (`apps/api/docs/error-contract.md`).
 *
 * Amounts are integers in the currency's minor unit. A manual payment stores no
 * amount, so its receipt has none to show (`amountMinor: null`), unless the
 * receipt carries a HOS-2687 data snapshot with a proven total.
 *
 * An add-on payment held by a page-charge mark is money pending a person's decision,
 * never the purchase's payment (GUARD:HELD-ROWS), so it is excluded from the add-on path.
 *
 * @module services/payment-receipt/receipt-read
 */

import {
    addonInstances,
    addonProducts,
    addons,
    and,
    eq,
    getDb,
    manualPayments,
    payments,
    plans,
    planVersions,
    receipts,
    subscriptions
} from '@repo/db';
import { type ReceiptSnapshot, ReceiptSnapshotSchema } from '@repo/schemas';
import { notHeldByPageChargeMark } from '@repo/service-core';
import { apiLogger } from '../../utils/logger.js';

/** What a receipt is for, as the document words it. */
export type ReceiptConcept =
    | { readonly kind: 'PLAN'; readonly name: string | null }
    | { readonly kind: 'ADDON'; readonly name: string | null };

/** One receipt, projected for display. */
export interface OwnReceipt {
    readonly id: string;
    readonly receiptNumber: number;
    readonly issuedAt: Date;
    readonly payerName: string | null;
    readonly payerEmail: string | null;
    /** Minor units; null for a manual payment, which stores no amount. */
    readonly amountMinor: number | null;
    readonly currency: string | null;
    readonly concept: ReceiptConcept;
    /**
     * HOS-2687 frozen data taken when the receipt was issued; `null` (or absent)
     * for a receipt issued before it, which prints as it always did.
     */
    readonly snapshot?: ReceiptSnapshot | null;
}

/**
 * Parses the stored snapshot. A row that does not match the schema is logged
 * and treated as "no snapshot" rather than printed half-trusted.
 *
 * @param input.receiptId - For the log line.
 * @param input.raw - `receipt.data_snapshot` as read.
 */
export function parseReceiptSnapshot(input: {
    readonly receiptId: string;
    readonly raw: unknown;
}): ReceiptSnapshot | null {
    if (input.raw === null || input.raw === undefined) return null;
    const parsed = ReceiptSnapshotSchema.safeParse(input.raw);
    if (parsed.success) return parsed.data;
    apiLogger.warn(
        { receiptId: input.receiptId },
        'Stored receipt snapshot does not match its schema'
    );
    return null;
}

/** Built per call, not at import: partial `@repo/db` mocks in route suites would trip a module-level read. */
function receiptColumns() {
    return {
        id: receipts.id,
        receiptNumber: receipts.receiptNumber,
        issuedAt: receipts.issuedAt,
        payerName: receipts.payerName,
        payerEmail: receipts.payerEmail,
        dataSnapshot: receipts.dataSnapshot
    };
}

/** Rows of the three ownership paths for one account, optionally narrowed to one receipt. */
async function readRows(input: {
    readonly userId: string;
    readonly receiptId?: string;
}): Promise<readonly OwnReceipt[]> {
    const db = getDb();
    const byId = input.receiptId ? eq(receipts.id, input.receiptId) : undefined;

    const [subscriptionPayments, manual, addonPayments] = await Promise.all([
        db
            .select({
                ...receiptColumns(),
                amountMinor: payments.amount,
                currency: payments.currency,
                conceptName: plans.name
            })
            .from(receipts)
            .innerJoin(payments, eq(payments.id, receipts.paymentId))
            .innerJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .where(and(eq(subscriptions.userId, input.userId), byId)),
        db
            .select({ ...receiptColumns(), conceptName: plans.name })
            .from(receipts)
            .innerJoin(manualPayments, eq(manualPayments.id, receipts.manualPaymentId))
            .innerJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .where(and(eq(subscriptions.userId, input.userId), byId)),
        db
            .select({
                ...receiptColumns(),
                amountMinor: payments.amount,
                currency: payments.currency,
                conceptName: addons.name
            })
            .from(receipts)
            .innerJoin(payments, eq(payments.id, receipts.paymentId))
            .innerJoin(addonInstances, eq(addonInstances.id, payments.addonInstanceId))
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .where(
                and(
                    eq(addonInstances.ownerId, input.userId),
                    notHeldByPageChargeMark(payments.id),
                    byId
                )
            )
    ]);

    return [
        ...subscriptionPayments.map(
            ({ conceptName, dataSnapshot, ...row }): OwnReceipt => ({
                ...row,
                concept: { kind: 'PLAN', name: conceptName },
                snapshot: parseReceiptSnapshot({ receiptId: row.id, raw: dataSnapshot })
            })
        ),
        ...manual.map(({ conceptName, dataSnapshot, ...row }): OwnReceipt => {
            const snapshot = parseReceiptSnapshot({ receiptId: row.id, raw: dataSnapshot });
            return {
                ...row,
                // The installment stores no amount; only a snapshot can prove one.
                amountMinor: snapshot?.amounts?.totalMinor ?? null,
                currency: snapshot?.amounts?.currency ?? null,
                concept: { kind: 'PLAN', name: conceptName },
                snapshot
            };
        }),
        ...addonPayments.map(
            ({ conceptName, dataSnapshot, ...row }): OwnReceipt => ({
                ...row,
                concept: { kind: 'ADDON', name: conceptName },
                snapshot: parseReceiptSnapshot({ receiptId: row.id, raw: dataSnapshot })
            })
        )
    ];
}

/**
 * Reads one receipt, only if the account owns it.
 *
 * @param input.receiptId - The receipt to read.
 * @param input.userId - The authenticated account.
 * @returns The receipt, or `null` when it does not exist OR is somebody else's.
 */
export async function readOwnReceipt(input: {
    readonly receiptId: string;
    readonly userId: string;
}): Promise<OwnReceipt | null> {
    const rows = await readRows({ userId: input.userId, receiptId: input.receiptId });
    return rows[0] ?? null;
}

/**
 * Lists the receipts an account owns, newest number first.
 *
 * @param input.userId - The authenticated account.
 */
export async function listOwnReceipts(input: {
    readonly userId: string;
}): Promise<readonly OwnReceipt[]> {
    const rows = await readRows({ userId: input.userId });
    return [...rows].sort((a, b) => b.receiptNumber - a.receiptNumber);
}
