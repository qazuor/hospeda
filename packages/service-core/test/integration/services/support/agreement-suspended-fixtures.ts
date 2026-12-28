/** A suspended CARD agreement, before and after the payment that brings it back (HOS-3565). */
import { coveredPeriods, type DrizzleClient, desc, eq, subscriptions } from '@repo/db';
import { expect } from 'vitest';
import {
    type ReactivateSuspendedPorts,
    reactivateSuspendedOnCreditedPayment
} from '../../../../src/services/billing/subscription/reactivate-suspended.service.js';
import { suspendForArrears } from '../../../../src/services/billing/subscription/suspend-for-arrears.service.js';
import { getServiceTestDb } from '../helpers.js';
import { agreementState, rejectedCycle } from './agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './outbox-before-cancel-notice.js';

const DAY_MS = 86_400_000;

/** The payer's status, then each child's. */
export const statusesOf = (state: Awaited<ReturnType<typeof agreementState>>) => [
    state.payer.status,
    ...state.children.map((child) => child.status)
];

/**
 * An agreement in grace whose clock already ran out and is now SUSPENDED. With
 * `cancelAuthorization: false` the rows are suspended by hand and the authorization stays
 * `active` (the «preapproval reactivated by hand» edge, H6), so S7 goes to ACTIVE; with the
 * default it suspends through S6, which cancels the authorization, so S7 goes to
 * CANCEL_SCHEDULED.
 */
export async function suspendedAgreement({ cancelAuthorization = true } = {}) {
    const cycle = await rejectedCycle({
        approveOnAttempt: 2,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    await cycle.notice();
    cycle.f.clock.advance({ ms: 10 * DAY_MS });
    if (cancelAuthorization) {
        const suspended = await suspendForArrears(
            {
                subscriptionId: cycle.f.payerId,
                event: 'GRACE_EXPIRED',
                occurrenceId: `${cycle.f.payerId}:grace-expired`
            },
            { ...cycle.ports, complements: {} as never }
        );
        expect(suspended).toMatchObject({ outcome: 'SUSPENDED' });
    } else {
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.userId, cycle.f.userId));
    }
    cycle.facts.length = 0;
    cycle.coverage.length = 0;
    return cycle;
}

/**
 * A suspended agreement whose unpaid month is already credited, with S7 still to run on it:
 * `s7` is the service itself, so a test decides what happens around its transaction.
 */
export async function creditedSuspendedAgreement() {
    const s = await suspendedAgreement({ cancelAuthorization: false });
    const db = getServiceTestDb();
    const { payer } = await agreementState(s.f);
    const suspendAgain = () =>
        db
            .update(subscriptions)
            .set({
                status: 'SUSPENDED',
                graceStartedAt: payer.graceStartedAt,
                graceEndsAt: payer.graceEndsAt
            })
            .where(eq(subscriptions.userId, s.f.userId));
    s.approveRetry();
    await s.notice();
    const [latest, previous] = await db
        .select({ paymentId: coveredPeriods.paymentId })
        .from(coveredPeriods)
        .where(eq(coveredPeriods.subscriptionId, s.f.payerId))
        .orderBy(desc(coveredPeriods.periodStart));
    if (!latest?.paymentId || !previous?.paymentId) throw new Error('Covered periods missing');
    await suspendAgain();
    s.facts.length = 0;
    s.coverage.length = 0;
    return {
        ...s,
        paymentId: latest.paymentId,
        previousPaymentId: previous.paymentId,
        suspendAgain,
        s7: (extra: Partial<ReactivateSuspendedPorts> & { readonly paymentId?: string } = {}) => {
            const { paymentId = latest.paymentId, ...ports } = extra;
            return reactivateSuspendedOnCreditedPayment(
                { paymentId: paymentId ?? '' },
                { ...s.ports, ...ports }
            );
        }
    };
}

/** Runs `write` in a transaction that stays open until `release`; resolves once it wrote. */
export async function heldTransaction(
    write: (tx: DrizzleClient) => Promise<unknown>
): Promise<{ readonly release: () => Promise<void> }> {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
        open = resolve;
    });
    let holder: Promise<void> = Promise.resolve();
    await new Promise<void>((resolve, reject) => {
        holder = getServiceTestDb().transaction(async (tx) => {
            await write(tx);
            resolve();
            await gate;
        });
        holder.catch(reject);
    });
    return {
        release: async () => {
            open();
            await holder;
        }
    };
}
