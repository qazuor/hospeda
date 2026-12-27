import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNotNull,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '@repo/db';

/**
 * Reads whether the user holds a live AGREEMENT child in one vertical, and, in
 * `findLiveAgreementVerticals`, every vertical that does. A child is identified
 * by its payment method, never by its class: `payment_method = 'AGREEMENT'`.
 *
 * Both reads are the single source for the "this vertical has a live agreement
 * child" predicate reused by A2.48 through A2.52 — do not write another query.
 *
 * @module live-agreement-child-reads
 */

/** The live child subscription in a vertical, if any, else `null`. */
export async function findLiveAgreementChild(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly tx?: DrizzleClient;
}): Promise<{ readonly id: string } | null> {
    const db = input.tx ?? getDb();
    const [row] = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.vertical, input.vertical),
                eq(subscriptions.paymentMethod, 'AGREEMENT'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .limit(1);
    return row ?? null;
}

/** Every vertical where the user holds a live AGREEMENT child. */
export async function findLiveAgreementVerticals(input: {
    readonly userId: string;
    readonly tx?: DrizzleClient;
}): Promise<readonly string[]> {
    const db = input.tx ?? getDb();
    const rows = await db
        .select({ vertical: subscriptions.vertical })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.paymentMethod, 'AGREEMENT'),
                isNotNull(subscriptions.vertical),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        );
    return rows.flatMap((row) => (row.vertical ? [row.vertical] : []));
}
