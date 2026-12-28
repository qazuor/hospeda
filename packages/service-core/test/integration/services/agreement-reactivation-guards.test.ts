// HOS-3565 (A2.29): what S7 must not do twice, must not do at all, or must undo whole.
import {
    type DrizzleClient,
    emailOutbox,
    emailOutboxModel,
    eq,
    payments,
    type SelectSubscription,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { ComplementPolicyPorts } from '../../../src/services/billing/subscription/complement-ports.js';
import { enqueuePaidAfterCancellationNotice } from '../../../src/services/billing/subscription/paid-after-cancellation-notice.js';
import { agreementFixtureNow, driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import {
    agreementState,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    creditedSuspendedAgreement,
    heldTransaction,
    statusesOf
} from './support/agreement-suspended-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const all = (status: string) => Array(4).fill(status);

describe('S7 on an agreement runs once', () => {
    it('the same payment again changes nothing', async () => {
        const s = await creditedSuspendedAgreement();
        expect(await s.s7()).toMatchObject({ outcome: 'REACTIVATED' });
        const before = await agreementState(s.f);
        expect(await s.s7()).toMatchObject({ outcome: 'NOT_APPLICABLE', reason: 'NOT_SUSPENDED' });
        expect(await agreementState(s.f)).toEqual(before);
        expect(s.facts).toHaveLength(1);
        expect(s.coverage).toHaveLength(3);
    });

    it('two connections waiting for the same payer: one returns it, the other loses the race', async () => {
        // Arrange: both calls read SUSPENDED and stop at the row lock.
        const s = await creditedSuspendedAgreement();
        const held = await heldTransaction((tx) =>
            tx.select().from(subscriptions).where(eq(subscriptions.id, s.f.payerId)).for('update')
        );
        const both = Promise.all([s.s7(), s.s7()]);
        await waitForLockWaiters(2);

        // Act
        await held.release();
        const results = await both;

        // Assert
        expect(
            results.map((r) => (r.outcome === 'NOT_APPLICABLE' ? r.reason : r.outcome)).sort()
        ).toEqual(['LOST_RACE', 'REACTIVATED']);
        expect(statusesOf(await agreementState(s.f))).toEqual(all('ACTIVE'));
        expect(s.facts).toHaveLength(1);
        expect(s.coverage).toHaveLength(3);
    });
});

describe('S7 on an agreement does not run', () => {
    it('on the payment of a month that was already paid', async () => {
        const s = await creditedSuspendedAgreement();
        expect(await s.s7({ paymentId: s.previousPaymentId })).toMatchObject({
            outcome: 'CONDITION_FAILED',
            failedCondition: 4
        });
        expect(statusesOf(await agreementState(s.f))).toEqual(all('SUSPENDED'));
        expect(s.facts).toEqual([]);
    });

    it('on a payment of another amount', async () => {
        const s = await creditedSuspendedAgreement();
        await getServiceTestDb()
            .update(payments)
            .set({ amount: 1 })
            .where(eq(payments.id, s.paymentId));
        expect(await s.s7()).toMatchObject({ outcome: 'CONDITION_FAILED', failedCondition: 2 });
        expect(statusesOf(await agreementState(s.f))).toEqual(all('SUSPENDED'));
    });
});

describe('S7 on an agreement', () => {
    it('marks a drifted child and returns the others', async () => {
        const s = await creditedSuspendedAgreement();
        const childId = s.f.childIds[1] ?? '';
        await driftChild({ tx: getServiceTestDb(), childId, status: 'CANCELLED' });
        expect(await s.s7()).toMatchObject({ outcome: 'REACTIVATED' });
        const state = await agreementState(s.f);
        expect(state.payer.status).toBe('ACTIVE');
        for (const child of state.children)
            expect(child.status).toBe(child.id === childId ? 'CANCELLED' : 'ACTIVE');
        expect(state.marks.map((mark) => [mark.subscriptionId, mark.reason])).toEqual([
            [childId, 'HIJA_DE_ACUERDO_DESALINEADA']
        ]);
        expect(s.coverage).toHaveLength(2);
    });

    it('returns nobody when the paid-after-cancellation mail cannot be enqueued', async () => {
        const s = await creditedSuspendedAgreement();
        await s.f.provider.cancel({ authorizationId: s.f.authorizationId });
        vi.spyOn(emailOutboxModel, 'enqueue').mockRejectedValueOnce(new Error('outbox down'));
        await expect(s.s7()).rejects.toThrow('outbox down');
        expect(statusesOf(await agreementState(s.f))).toEqual(all('SUSPENDED'));
        expect(s.facts).toEqual([]);
        expect(s.coverage).toEqual([]);
    });

    it('never asks for add-ons nor scheduled changes, toward either destination', async () => {
        const s = await creditedSuspendedAgreement();
        const touched = vi.fn(async (): Promise<never> => {
            throw new Error('An agreement has no add-ons');
        });
        const complements: ComplementPolicyPorts = { addonPolicy: touched, listing: touched };
        const applyScheduledChange = vi.fn();
        const wired = { complements, scheduledChangeApplier: { applyScheduledChange } } as never;

        const active = await s.s7(wired);
        await s.suspendAgain();
        await s.f.provider.cancel({ authorizationId: s.f.authorizationId });
        const scheduled = await s.s7(wired);

        expect(active).toMatchObject({ outcome: 'REACTIVATED', destination: 'ACTIVE' });
        expect(active).not.toHaveProperty('complements');
        expect(scheduled).toMatchObject({ destination: 'CANCEL_SCHEDULED' });
        expect(touched).not.toHaveBeenCalled();
        expect(applyScheduledChange).not.toHaveBeenCalled();
    });
});

describe('the paid-after-cancellation notice of an agreement', () => {
    const enqueue = async (tx: DrizzleClient, subscription: SelectSubscription) =>
        enqueuePaidAfterCancellationNotice({
            tx,
            subscription,
            serviceEndsAt: agreementFixtureNow,
            recurringAddonsCut: false
        });

    it('is enqueued once however many times it is asked for, and skipped with nobody to write to', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const [payer] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId));
            if (!payer) throw new Error('Payer missing');
            const mails = () =>
                tx.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId));

            // No row answers to this payer, so the reader finds no recipient.
            await enqueue(tx, { ...payer, id: crypto.randomUUID() });
            expect(await mails()).toEqual([]);

            await enqueue(tx, payer);
            await enqueue(tx, payer);
            expect(await mails()).toHaveLength(1);
        });
    });
});
