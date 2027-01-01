import {
    and,
    asc,
    desc,
    eq,
    getDb,
    idempotencyKeys,
    inArray,
    isNotNull,
    manualPayments,
    or,
    payments,
    refunds,
    sql
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { SubscriptionOpenRefund } from '@repo/schemas';
import { findRevocablePayment, providerRefundWindow, resolveEntityRefs } from '@repo/service-core';
import { getClock } from '../../../utils/clock';
import { readRefundRejection } from './read-open-refunds-rejection';

const logger = createLogger('open-refunds');

/**
 * Read REQUESTED and unsettled provider-rejected FAILED rows for this subscription (I-7).
 *
 * The scope is the subscription plus the owner of the payment its revocation would refund
 * (HOS-3025). `findRevocablePayment` walks the succession back and stops at the first row with a
 * credited payment, so a successor living on a predecessor's credit sees that one predecessor
 * and never a farther one: the screen reads the same owner the act writes to.
 *
 * It names the payment of each refund (person, email, plan), so call it only after checking the
 * actor's permission. A failed read of the names rejects.
 */
export async function readOpenRefunds({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<{ readonly items: readonly SubscriptionOpenRefund[] }> {
    const revocable = await findRevocablePayment({ tx: getDb(), subscriptionId });
    const chainIds = [
        ...new Set([subscriptionId, revocable?.ownerSubscriptionId ?? subscriptionId])
    ];
    const requestedRows = await getDb()
        .select({
            refundId: refunds.id,
            refundAmount: refunds.amount,
            reason: refunds.reason,
            requestedAt: refunds.createdAt,
            paymentId: refunds.paymentId,
            paymentFactAt: payments.factAt,
            manualPaymentId: refunds.manualPaymentId
        })
        .from(refunds)
        .leftJoin(payments, eq(payments.id, refunds.paymentId))
        .leftJoin(manualPayments, eq(manualPayments.id, refunds.manualPaymentId))
        .where(
            and(
                eq(refunds.status, 'REQUESTED'),
                or(
                    inArray(payments.subscriptionId, chainIds),
                    inArray(manualPayments.subscriptionId, chainIds)
                )
            )
        )
        .orderBy(asc(refunds.createdAt), asc(refunds.id));

    const rejectedKeys = await getDb()
        .select()
        .from(idempotencyKeys)
        .where(
            and(
                eq(idempotencyKeys.operation, 'REFUND_CREATE'),
                sql`${idempotencyKeys.result}->>'outcome' = 'REJECTED'`,
                isNotNull(idempotencyKeys.completedAt)
            )
        )
        .orderBy(desc(idempotencyKeys.completedAt));
    const keyByRefund = new Map<string, (typeof rejectedKeys)[number]>();
    for (const key of rejectedKeys)
        if (!keyByRefund.has(key.subjectId)) keyByRefund.set(key.subjectId, key);
    const failedRows = await getDb()
        .select({
            refundId: refunds.id,
            refundAmount: refunds.amount,
            reason: refunds.reason,
            requestedAt: refunds.createdAt,
            paymentId: refunds.paymentId,
            paymentFactAt: payments.factAt,
            manualPaymentId: refunds.manualPaymentId,
            updatedAt: refunds.updatedAt
        })
        .from(refunds)
        .innerJoin(payments, eq(payments.id, refunds.paymentId))
        .where(
            and(
                eq(refunds.status, 'FAILED'),
                inArray(payments.subscriptionId, chainIds),
                sql`${refunds.paymentId} IS NOT NULL`
            )
        );
    const failedPaymentIds = [
        ...new Set(failedRows.map((row) => row.paymentId).filter((id): id is string => id !== null))
    ];
    const executions =
        failedPaymentIds.length > 0
            ? await getDb()
                  .select({
                      paymentId: refunds.paymentId,
                      amount: refunds.amount,
                      updatedAt: refunds.updatedAt
                  })
                  .from(refunds)
                  .where(
                      and(
                          inArray(refunds.paymentId, failedPaymentIds),
                          eq(refunds.status, 'EXECUTED')
                      )
                  )
            : [];
    const rows = [
        ...requestedRows.map((row) => ({
            ...row,
            status: 'REQUESTED' as const,
            providerRejection: null
        })),
        ...failedRows.flatMap((row) => {
            const key = keyByRefund.get(row.refundId);
            const rejectedAt = key?.completedAt;
            if (!key || !rejectedAt) return [];
            const rejection = readRefundRejection({
                result: key.result,
                refundId: row.refundId,
                warn: (context, message) => logger.warn(context, message)
            });
            if (!rejection) return [];
            const settledAfterRejection = executions
                .filter(
                    (execution) =>
                        execution.paymentId === row.paymentId && execution.updatedAt >= rejectedAt
                )
                .reduce((total, execution) => total + execution.amount, 0);
            if (settledAfterRejection >= row.refundAmount) return [];
            return [
                {
                    ...row,
                    status: 'FAILED' as const,
                    providerRejection: {
                        code: rejection.code,
                        message: rejection.message,
                        detail: rejection.detail,
                        rejectedAt: rejectedAt.toISOString()
                    }
                }
            ];
        })
    ].sort(
        (a, b) =>
            a.requestedAt.getTime() - b.requestedAt.getTime() ||
            a.refundId.localeCompare(b.refundId)
    );

    const { refFor } = await resolveEntityRefs({
        refs: rows.flatMap((row) => [
            ...(row.paymentId ? [{ type: 'payment' as const, id: row.paymentId }] : []),
            ...(row.manualPaymentId
                ? [{ type: 'manualPayment' as const, id: row.manualPaymentId }]
                : [])
        ])
    });
    return {
        items: rows.map((row) => {
            if (row.paymentId) {
                if (!row.paymentFactAt)
                    throw new Error(`Payment ${row.paymentId} has no fact date`);
                const window = providerRefundWindow({
                    factAt: row.paymentFactAt,
                    now: getClock().clock.now()
                });
                return {
                    refundId: row.refundId,
                    refundAmount: row.refundAmount,
                    reason: row.reason,
                    requestedAt: row.requestedAt.toISOString(),
                    status: row.status,
                    providerRejection: row.providerRejection,
                    payment: {
                        source: 'PAYMENT',
                        id: row.paymentId,
                        ref: refFor({ type: 'payment', id: row.paymentId })
                    },
                    providerRefundWindow: {
                        open: window.open,
                        closesAt: window.closesAt.toISOString()
                    }
                };
            }
            if (row.manualPaymentId) {
                return {
                    refundId: row.refundId,
                    refundAmount: row.refundAmount,
                    reason: row.reason,
                    requestedAt: row.requestedAt.toISOString(),
                    status: row.status,
                    providerRejection: row.providerRejection,
                    payment: {
                        source: 'MANUAL_PAYMENT',
                        id: row.manualPaymentId,
                        ref: refFor({ type: 'manualPayment', id: row.manualPaymentId })
                    },
                    providerRefundWindow: null
                };
            }
            throw new Error(`Refund ${row.refundId} has no payment ledger`);
        })
    };
}
