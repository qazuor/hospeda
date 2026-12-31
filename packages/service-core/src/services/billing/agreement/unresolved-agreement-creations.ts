/**
 * Agreement payers the window expiry abandoned while a creation of theirs was never answered
 * (HOS-4546, AC-19.8): Mercado Pago may hold a preapproval under our reference with no link here.
 * Until the creations sweep settles them, no act reports their agreement closed.
 *
 * @module services/billing/agreement/unresolved-agreement-creations
 */
import {
    agreements,
    agreementVersions,
    and,
    type DrizzleClient,
    desc,
    eq,
    idempotencyKeys,
    subscriptions,
    users
} from '@repo/db';
import { readCreationLookup } from '../subscription/resolve-live-commitment';

/** One abandoned payer with at least one creation of unknown outcome. */
export interface UnresolvedAgreementCreation {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly agreementId: string;
    readonly agreementStatus: string;
    /** The email the sweep searches first. */
    readonly payerEmail: string;
    readonly newestKeyCreatedAt: Date;
    /** The keys whose outcome at the provider is unknown. */
    readonly unresolvedKeys: readonly string[];
}

/**
 * Reads the abandoned CARD agreement payers with an unresolved creation.
 *
 * @param input.agreementId - Only those of one agreement
 * @param input.userId - Only those of one customer
 */
export async function readUnresolvedAgreementCreations(input: {
    readonly tx: DrizzleClient;
    readonly agreementId?: string;
    readonly userId?: string;
}): Promise<readonly UnresolvedAgreementCreation[]> {
    const rows = await input.tx
        .select({
            subscriptionId: subscriptions.id,
            userId: agreements.customerUserId,
            agreementId: agreements.id,
            agreementStatus: agreements.status,
            declaredPayerEmail: subscriptions.declaredPayerEmail,
            userEmail: users.email,
            key: idempotencyKeys.key,
            result: idempotencyKeys.result,
            completedAt: idempotencyKeys.completedAt,
            createdAt: idempotencyKeys.createdAt
        })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .innerJoin(users, eq(users.id, agreements.customerUserId))
        .innerJoin(
            idempotencyKeys,
            and(
                eq(idempotencyKeys.subjectId, subscriptions.id),
                eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
            )
        )
        .where(
            and(
                eq(subscriptions.class, 'ACUERDO'),
                eq(subscriptions.paymentMethod, 'CARD'),
                eq(subscriptions.status, 'ABANDONED'),
                input.agreementId ? eq(agreements.id, input.agreementId) : undefined,
                input.userId ? eq(agreements.customerUserId, input.userId) : undefined
            )
        )
        .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key));
    const found = new Map<string, UnresolvedAgreementCreation>();
    const newest = new Map<string, Date>();
    for (const row of rows) {
        const { subscriptionId } = row;
        if (!newest.has(subscriptionId)) newest.set(subscriptionId, row.createdAt);
        if (!readCreationLookup(row).unresolved) continue;
        const known = found.get(subscriptionId);
        found.set(subscriptionId, {
            subscriptionId,
            userId: row.userId,
            agreementId: row.agreementId,
            agreementStatus: row.agreementStatus,
            payerEmail: row.declaredPayerEmail ?? row.userEmail,
            newestKeyCreatedAt: newest.get(subscriptionId) ?? row.createdAt,
            unresolvedKeys: [...(known?.unresolvedKeys ?? []), row.key]
        });
    }
    return [...found.values()];
}
