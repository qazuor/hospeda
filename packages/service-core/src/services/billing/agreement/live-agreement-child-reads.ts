import {
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNotNull,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '@repo/db';
import { alias } from 'drizzle-orm/pg-core';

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

/** The agreement terms a live child's pricing situation needs (AC-7.5). */
export interface LiveAgreementChildTerms {
    /** The agreement the child belongs to, reached through its payer. */
    readonly agreementId: string;
    /** The child's own status: `PENDING_AUTHORIZATION` or any other live status. */
    readonly status: string;
    /** The agreement version's payment method, `CARD` or `MANUAL`. */
    readonly paymentMethod: 'CARD' | 'MANUAL';
}

/**
 * Reads the terms the pricing situation needs for a live AGREEMENT child in one
 * vertical, else `null`. Same live-child predicate as
 * {@link findLiveAgreementChild}, enriched with the child's status and the
 * agreement id and payment method of its payer's version.
 */
export async function findLiveAgreementChildTerms(input: {
    readonly userId: string;
    readonly vertical: string;
}): Promise<LiveAgreementChildTerms | null> {
    const payers = alias(subscriptions, 'payer');
    const [row] = await getDb()
        .select({
            status: subscriptions.status,
            agreementId: agreementVersions.agreementId,
            paymentMethod: agreementVersions.paymentMethod
        })
        .from(subscriptions)
        .innerJoin(payers, eq(subscriptions.payerSubscriptionId, payers.id))
        .innerJoin(agreementVersions, eq(agreementVersions.id, payers.agreementVersionId))
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.vertical, input.vertical),
                eq(subscriptions.paymentMethod, 'AGREEMENT'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .limit(1);
    if (!row) return null;
    if (row.paymentMethod !== 'CARD' && row.paymentMethod !== 'MANUAL') return null;
    return {
        agreementId: row.agreementId,
        status: row.status,
        paymentMethod: row.paymentMethod
    };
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

/**
 * Whether the user holds, in any vertical, a live AGREEMENT child of an agreement already
 * accepted. A child of an agreement only offered is `PENDING_AUTHORIZATION`, which is live for
 * the vertical (nobody can buy over it) and is not a purchase yet (HOS-3442).
 */
export async function hasStartedAgreementChild(input: {
    readonly userId: string;
    readonly tx?: DrizzleClient;
}): Promise<boolean> {
    const db = input.tx ?? getDb();
    // Inside the function: a module-level read breaks every consumer that mocks `@repo/db`.
    const startedStatuses = LIVE_SUBSCRIPTION_STATUSES.filter(
        (status) => status !== 'PENDING_AUTHORIZATION'
    );
    const [row] = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.paymentMethod, 'AGREEMENT'),
                inArray(subscriptions.status, startedStatuses)
            )
        )
        .limit(1);
    return row !== undefined;
}
