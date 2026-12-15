import type { DrizzleClient } from '@repo/db';
import { and, eq, reconciliationMarkPayments, reconciliationMarks } from '@repo/db';
import { min } from 'drizzle-orm';

/**
 * When a chargeback of one payment was registered (HOS-3057): the payment's
 * earliest hang on a `CONTRACARGO` mark (`reconciliation_mark_payment.hung_at`,
 * written with the billing clock). The hang is per payment, unlike the mark's
 * `placed_at`, which an earlier chargeback of another payment of the same
 * subscription may have set.
 *
 * @param input.tx - The caller's transaction
 * @param input.paymentId - The charged-back payment
 * @returns `{ registeredAt }`, `null` when the payment hangs on no CONTRACARGO mark
 */
export async function readChargebackRegisteredAt(input: {
    readonly tx: DrizzleClient;
    readonly paymentId: string;
}): Promise<{ readonly registeredAt: Date | null }> {
    const [row] = await input.tx
        .select({ registeredAt: min(reconciliationMarkPayments.hungAt) })
        .from(reconciliationMarkPayments)
        .innerJoin(
            reconciliationMarks,
            eq(reconciliationMarks.id, reconciliationMarkPayments.markId)
        )
        .where(
            and(
                eq(reconciliationMarkPayments.paymentId, input.paymentId),
                eq(reconciliationMarks.reason, 'CONTRACARGO')
            )
        );
    return { registeredAt: row?.registeredAt ?? null };
}
