import type { DrizzleClient } from '@repo/db';
import type { EntityRef } from '@repo/schemas';
import { resolveEntityRefs } from '../../entity-ref/resolve-entity-refs';

/** The payment a refund returns, with the reference that names it to staff. */
export type ReferencedRefundPayment = {
    readonly source: 'PAYMENT' | 'MANUAL_PAYMENT';
    readonly id: string;
    readonly ref: EntityRef;
};

/** The two columns of a refund that say which payment it returns; exactly one is set. */
type RefundPaymentRow = {
    readonly paymentId: string | null;
    readonly manualPaymentId: string | null;
};

function sourceOf(row: RefundPaymentRow) {
    return row.paymentId
        ? ({ source: 'PAYMENT', id: row.paymentId, type: 'payment' } as const)
        : ({
              source: 'MANUAL_PAYMENT',
              id: row.manualPaymentId as string,
              type: 'manualPayment'
          } as const);
}

/**
 * Names the payments behind a page of refunds: one query for the card payments and one for the
 * manual ones, whatever the number of rows. A failed query rejects, so no list of refunds is
 * answered without saying whose they are.
 *
 * INTERNAL: it returns names and emails and checks no permission.
 *
 * @param input.rows - The refunds of the page
 * @param input.tx - Transaction of the list
 * @returns The payment of one of those rows
 */
export async function resolveRefundPayments(input: {
    readonly rows: readonly RefundPaymentRow[];
    readonly tx: DrizzleClient;
}): Promise<(row: RefundPaymentRow) => ReferencedRefundPayment> {
    const { refFor } = await resolveEntityRefs({ refs: input.rows.map(sourceOf), tx: input.tx });
    return (row) => {
        const { source, id, type } = sourceOf(row);
        return { source, id, ref: refFor({ type, id }) };
    };
}
