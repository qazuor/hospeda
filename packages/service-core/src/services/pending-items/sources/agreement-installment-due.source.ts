import { and, eq, getDb, inArray, manualPayments, subscriptions } from '@repo/db';
import { exists } from 'drizzle-orm';
import type { PendingSource } from '../pending-source';

/** Count each live manual payer once, regardless of its lines or installment history. */
export async function countAgreementInstallmentsDue(input: {
    readonly userId: string;
}): Promise<number> {
    const db = getDb();
    const rows = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.class, 'ACUERDO'),
                eq(subscriptions.paymentMethod, 'MANUAL'),
                inArray(subscriptions.status, [
                    'PENDING_AUTHORIZATION',
                    'ACTIVE',
                    'GRACE_PERIOD',
                    'SUSPENDED',
                    'CANCEL_SCHEDULED'
                ]),
                exists(
                    db
                        .select({ id: manualPayments.id })
                        .from(manualPayments)
                        .where(
                            and(
                                eq(manualPayments.subscriptionId, subscriptions.id),
                                eq(manualPayments.entry, 'INSTALLMENT'),
                                eq(manualPayments.status, 'AWAITING')
                            )
                        )
                )
            )
        );
    return rows.length;
}

/** An installment needs attention even before it is overdue. */
export function createAgreementInstallmentDueSource(): PendingSource {
    return {
        kind: 'agreement_installment_due',
        severity: 'warning',
        href: '/mi-cuenta/suscripcion',
        appliesTo: () => true,
        count: async ({ actor }) => ({
            count: await countAgreementInstallmentsDue({ userId: actor.id })
        })
    };
}
