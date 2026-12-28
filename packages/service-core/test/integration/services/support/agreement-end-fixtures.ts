/**
 * Fixtures of the clocks that end an agreement (HOS-3569, HOS-3596): two real connections that
 * race for the same agreement. The payer's own cancellation writers belong to other leaves, so
 * {@link cancelPayerAs} does what each of them must do with the shared core.
 */
import {
    type AgreementEndReason,
    agreements,
    agreementVersions,
    coverageLosses,
    type DrizzleClient,
    eq,
    inArray,
    reconciliationMarks,
    SYSTEM_USER_ID,
    subscriptions,
    users
} from '@repo/db';
import { lockAgreementScopeForPayer } from '../../../../src/services/billing/agreement/agreement-scope-lock.ts';
import { isTerminalAgreementStatus } from '../../../../src/services/billing/agreement/map-payer-status.ts';
import type { SubscriptionStatus } from '../../../../src/services/billing/agreement/payer-transition.ts';
import { propagatePayerTransition } from '../../../../src/services/billing/agreement/propagate-payer-transition.ts';
import { seedAgreement } from '../agreement-fixtures.ts';
import { getServiceTestPool } from '../helpers.ts';

/** Three verticals, so "once per child" is not "once". */
export const threeLines = [
    { vertical: 'venue' },
    { vertical: 'experience' },
    { vertical: 'accommodation' }
] as const;

/** An agreement of three children whose scheduled end is `serviceEndsAt`, created on that year. */
export async function seedScheduledAgreement(input: {
    readonly tx: DrizzleClient;
    readonly serviceEndsAt: Date;
    readonly createdAt: Date;
    readonly paymentMethod?: 'CARD' | 'MANUAL';
}) {
    const { tx, serviceEndsAt, createdAt, paymentMethod } = input;
    const f = await seedAgreement({
        tx,
        paymentMethod,
        state: 'CANCEL_SCHEDULED',
        lines: threeLines
    });
    await tx
        .update(subscriptions)
        .set({ serviceEndsAt, createdAt })
        .where(inArray(subscriptions.id, [f.payerId, ...f.childIds]));
    return f;
}

/** The person every automatic lift is attributed to. */
export async function seedSystemUser(tx: DrizzleClient): Promise<void> {
    await tx
        .insert(users)
        .values({
            id: SYSTEM_USER_ID,
            slug: 'agreement-end-system',
            email: 'agreement-end-system@example.test',
            isSystemAccount: true
        })
        .onConflictDoNothing();
}

/** Everything the end of an agreement writes. */
export async function readAgreementEnd(
    tx: DrizzleClient,
    f: Pick<Awaited<ReturnType<typeof seedAgreement>>, 'agreementId' | 'payerId' | 'userId'>
) {
    const [agreement] = await tx.select().from(agreements).where(eq(agreements.id, f.agreementId));
    const [version] = await tx
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, f.agreementId));
    const [payer] = await tx.select().from(subscriptions).where(eq(subscriptions.id, f.payerId));
    const children = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.payerSubscriptionId, f.payerId));
    const losses = await tx
        .select()
        .from(coverageLosses)
        .where(eq(coverageLosses.userId, f.userId));
    const marks = await tx
        .select()
        .from(reconciliationMarks)
        .where(
            inArray(reconciliationMarks.subscriptionId, [
                f.payerId,
                ...children.map((child) => child.id)
            ])
        );
    if (!agreement || !version || !payer) throw new Error('Agreement fixture missing');
    return { agreement, version, payer, children, losses, marks };
}

/**
 * Ends a payer the way every writer of its cancellation must: agreement scope, payer, guarded
 * write, propagation. Answers whether it wrote. `whileLocked` runs before the commit.
 */
export async function cancelPayerAs(input: {
    readonly db: DrizzleClient;
    readonly payerId: string;
    readonly cause: AgreementEndReason;
    readonly now: Date;
    readonly whileLocked?: () => Promise<void>;
}): Promise<boolean> {
    const { db, payerId, cause, now } = input;
    return db.transaction(async (tx) => {
        const scopeLock = await lockAgreementScopeForPayer({ tx, payerSubscriptionId: payerId });
        if (!scopeLock) throw new Error('Not a payer');
        const [payer] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, payerId))
            .for('update');
        if (!payer) throw new Error('Missing payer');
        const payerPreviousStatus = payer.status as SubscriptionStatus;
        const writes = !isTerminalAgreementStatus(payerPreviousStatus);
        if (writes) {
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED', updatedAt: now })
                .where(eq(subscriptions.id, payerId));
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: payerId,
                payerPreviousStatus,
                transition: { kind: 'CANCELLED', cause, scopeLock },
                now,
                onMismatch: 'MARK'
            });
        }
        await input.whileLocked?.();
        return writes;
    });
}

/** Waits until another connection of this test is blocked on a row lock. */
export async function waitForBlockedWriter(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const { rows } = await getServiceTestPool().query<{ blocked: number }>(
            `SELECT count(*)::int AS blocked FROM pg_stat_activity
             WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`
        );
        if ((rows[0]?.blocked ?? 0) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('No writer got blocked');
}
