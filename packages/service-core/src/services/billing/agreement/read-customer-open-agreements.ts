import {
    agreements,
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '@repo/db';

/** One open agreement of a customer, with the status of its live payer, if any. */
export interface CustomerOpenAgreement {
    readonly agreementId: string;
    readonly status: 'OFFERED' | 'ACTIVE';
    /** The live `ACUERDO` payer's status, or `null` when the agreement has none. */
    readonly payerStatus: string | null;
    /** When that payer's service ends, set only while its cancellation is scheduled. */
    readonly payerServiceEndsAt: Date | null;
}

/**
 * The customer's agreements that are still `OFFERED` or `ACTIVE`, each with the
 * status of its live payer. Shared by the offer, its preview and the authorize
 * checks: the same rows decide `AGREEMENT_ALREADY_OFFERED`,
 * `AGREEMENT_ALREADY_LIVE` and `AGREEMENT_PREVIOUS_NOT_ENDED` (AC-1.4, D14).
 *
 * @param input.tx - The caller's transaction, or `undefined` for the shared pool
 * @param input.customerUserId - The agreement's customer
 */
export async function readCustomerOpenAgreements(input: {
    readonly tx?: DrizzleClient;
    readonly customerUserId: string;
}): Promise<readonly CustomerOpenAgreement[]> {
    const db = input.tx ?? getDb();
    const rows = await db
        .select({ id: agreements.id, status: agreements.status })
        .from(agreements)
        .where(
            and(
                eq(agreements.customerUserId, input.customerUserId),
                inArray(agreements.status, ['OFFERED', 'ACTIVE'])
            )
        );
    if (rows.length === 0) return [];

    const payers = await db
        .select({
            agreementId: agreementVersions.agreementId,
            status: subscriptions.status,
            serviceEndsAt: subscriptions.serviceEndsAt
        })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .where(
            and(
                eq(subscriptions.userId, input.customerUserId),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        );
    const payerByAgreement = new Map<string, (typeof payers)[number]>();
    for (const payer of payers) {
        if (!payerByAgreement.has(payer.agreementId)) {
            payerByAgreement.set(payer.agreementId, payer);
        }
    }
    return rows.map((row) => ({
        agreementId: row.id,
        status: row.status as 'OFFERED' | 'ACTIVE',
        payerStatus: payerByAgreement.get(row.id)?.status ?? null,
        payerServiceEndsAt: payerByAgreement.get(row.id)?.serviceEndsAt ?? null
    }));
}
