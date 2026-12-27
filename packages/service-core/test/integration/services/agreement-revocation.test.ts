// HOS-3570 (A2.35): revoking an agreement returns its whole charge and forces its children (S36).
import { emailOutboxModel, eq, payments, refunds, subscriptions } from '@repo/db';
import { type PaymentProvider, PaymentProviderError } from '@repo/payments';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { confirmRefund } from '../../../src/services/billing/refund/confirm-refund.service.js';
import { retryRefundProviderCalls } from '../../../src/services/billing/refund/retry-refund-provider-calls.service.js';
import { previewSubscriptionRevocation } from '../../../src/services/billing/subscription/revocation-reading.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    ENDED,
    endableAgreement,
    lineVerticals,
    mailAgreement,
    mailsOf,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    cancelPayerAs,
    readAgreementEnd,
    waitForBlockedWriter
} from './support/agreement-end-fixtures.js';
import {
    agreementState,
    creditedCharge,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const template = 'billing.revocation-cancel';
type Seed = NonNullable<Parameters<typeof endableAgreement>[0]>;

/** An agreement of three lines whose single charge of 45.000,00 was just credited. */
async function paidAgreement(seed: Seed = {}) {
    const a = await endableAgreement({ amountMinor: 4_500_000, ...seed });
    const { chargeId } = await creditedCharge(a.f, a.ports);
    const [payment] = await getServiceTestDb()
        .select()
        .from(payments)
        .where(eq(payments.subscriptionId, a.f.payerId));
    if (!payment) throw new Error('Credited payment missing');
    a.facts.length = 0;
    a.coverage.length = 0;
    return { ...a, chargeId, payment, actor: await staffActor() };
}

const refundsOf = (paymentId: string) =>
    getServiceTestDb().select().from(refunds).where(eq(refunds.paymentId, paymentId));

/** Moves only the payer, to a state its children are then given too. */
async function moveAll(payerId: string, childIds: readonly string[], set: object) {
    for (const id of [payerId, ...childIds])
        await getServiceTestDb().update(subscriptions).set(set).where(eq(subscriptions.id, id));
}

describe('S36 on an agreement payer', () => {
    it('previews the whole charge, then ends everything and requests it back once', async () => {
        // Arrange
        const { f, ports, facts, coverage, payment, actor } = await paidAgreement();
        const seenAtCancel: unknown[] = [];
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (input) => {
            seenAtCancel.push(await statusesOf(f));
            return realCancel(input);
        });
        const refund = vi.spyOn(f.provider, 'refund');
        const before = await agreementState(f);

        // Act: the preview
        const preview = await previewSubscriptionRevocation(
            { actor, subscriptionId: f.payerId },
            ports
        );

        // Assert: it shows the full amount and writes nothing
        expect(preview).toMatchObject({
            subscriptionId: f.payerId,
            origin: 'ACTIVE',
            payment: {
                source: 'PAYMENT',
                id: payment.id,
                amount: 4_500_000,
                currency: 'ARS',
                ownerSubscriptionId: f.payerId
            },
            windowEndsAt: new Date('2027-01-06T03:00:00.000Z'),
            effects: { cancelsAuthorization: true, endsServiceAt: 'NOW', requestsRefund: true }
        });
        expect(await agreementState(f)).toEqual(before);
        expect(await refundsOf(payment.id)).toEqual([]);

        // Act: the confirmation of that payment
        const result = await revokeSubscription(
            { actor, subscriptionId: f.payerId, expectedPaymentId: preview.payment.id },
            ports
        );

        // Assert
        const now = f.clock.now();
        const requested = await refundsOf(payment.id);
        expect(requested).toEqual([
            expect.objectContaining({ amount: 4_500_000, status: 'REQUESTED' })
        ]);
        expect(result).toEqual({
            subscriptionId: f.payerId,
            origin: 'ACTIVE',
            serviceEndedAt: now,
            refundId: requested[0]?.id,
            refundAmount: 4_500_000,
            payment: { source: 'PAYMENT', id: payment.id },
            cancelCall: 'SENT',
            orphanedAddonIds: [],
            oneTimeAddonRefunds: [],
            addonCancelCalls: []
        });
        // Revoking requests the refund; the money only moves when staff confirms it.
        expect(refund).not.toHaveBeenCalled();
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement).toMatchObject({ endReason: 'REVOKED', endedAt: now });
        expect(end.losses.map((loss) => loss.vertical).sort()).toEqual(lineVerticals);
        expect(end.marks).toEqual([]);
        expect(seenAtCancel).toEqual([ENDED]);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S36' })).toEqual([
            expect.objectContaining({ actorType: 'admin', actorId: actor.id })
        ]);
        expect(coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        expect(facts).toEqual([
            {
                kind: 'SUBSCRIPTION_CANCELLED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(lineVerticals),
                lineCount: 3,
                actorKind: 'ADMIN',
                cancelledBy: 'ADMIN',
                path: 'REVOKED',
                wasScheduled: false,
                occurredAt: now
            }
        ]);
        const mails = await mailsOf({ userId: f.userId, template });
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toEqual({
            subscriptionId: f.payerId,
            locale: 'es',
            accountUnclaimed: expect.any(Boolean),
            agreement: mailAgreement
        });
    });

    it.each([
        [
            'GRACE_PERIOD',
            { graceStartedAt: new Date('2026-12-27'), graceEndsAt: new Date('2027-01-02') }
        ],
        ['CANCEL_SCHEDULED', { serviceEndsAt: new Date('2027-01-26T12:00:00Z') }]
    ] as const)('revokes from %s and clears its clocks', async (status, clocks) => {
        const { f, ports, facts, payment, actor } = await paidAgreement();
        await moveAll(f.payerId, f.childIds, { status, ...clocks });
        await revokeSubscription({ actor, subscriptionId: f.payerId }, ports);
        expect(await statusesOf(f)).toEqual(ENDED);
        const { payer } = await agreementState(f);
        expect(payer).toMatchObject({
            serviceEndsAt: f.clock.now(),
            graceStartedAt: null,
            graceEndsAt: null
        });
        expect(facts).toEqual([
            expect.objectContaining({ wasScheduled: status === 'CANCEL_SCHEDULED' })
        ]);
        expect(await refundsOf(payment.id)).toHaveLength(1);
    });

    it('is open through the last Argentina minute of the tenth day and closed after it', async () => {
        const { f, ports, payment, actor } = await paidAgreement();
        const input = { actor, subscriptionId: f.payerId };
        // The charge is of December 26: January 5 is day 10, and it ends at 03:00Z of the 6th.
        f.clock.set({ at: new Date('2027-01-06T03:00:00.000Z') });
        const before = await agreementState(f);
        await expect(previewSubscriptionRevocation(input, ports)).rejects.toMatchObject({
            reason: 'REVOCATION_WINDOW_CLOSED'
        });
        await expect(revokeSubscription(input, ports)).rejects.toMatchObject({
            reason: 'REVOCATION_WINDOW_CLOSED'
        });
        expect(await agreementState(f)).toEqual(before);
        expect(await refundsOf(payment.id)).toEqual([]);

        f.clock.set({ at: new Date('2027-01-06T02:00:00.000Z') });
        expect((await revokeSubscription(input, ports)).refundAmount).toBe(4_500_000);
    });

    it('refuses a suspended agreement and writes nothing', async () => {
        const { f, ports, payment, actor } = await paidAgreement();
        await moveAll(f.payerId, f.childIds, { status: 'SUSPENDED' });
        const before = await agreementState(f);
        for (const act of [
            () => previewSubscriptionRevocation({ actor, subscriptionId: f.payerId }, ports),
            () => revokeSubscription({ actor, subscriptionId: f.payerId }, ports)
        ])
            await expect(act()).rejects.toMatchObject({ reason: 'REVOCATION_STATE_NOT_ALLOWED' });
        expect(await agreementState(f)).toEqual(before);
        expect(await refundsOf(payment.id)).toEqual([]);
    });

    it('forces a drifted live child, whose mark opens and is lifted by the actor', async () => {
        const { f, ports, actor } = await paidAgreement();
        const [drifted = '', terminal = ''] = f.childIds;
        const db = getServiceTestDb();
        await driftChild({ tx: db, childId: drifted, status: 'PENDING_AUTHORIZATION' });
        await driftChild({ tx: db, childId: terminal, status: 'ABANDONED' });
        await revokeSubscription({ actor, subscriptionId: f.payerId }, ports);
        const state = await agreementState(f);
        for (const child of state.children)
            expect(child.status).toBe(child.id === terminal ? 'ABANDONED' : 'CANCELLED');
        expect(state.marks.filter((mark) => mark.subscriptionId === drifted)).toEqual([
            expect.objectContaining({
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: f.clock.now(),
                liftedBy: actor.id
            })
        ]);
        expect(state.marks.every((mark) => mark.liftedAt !== null)).toBe(true);
    });

    it('two simultaneous revocations leave one end and one refund', async () => {
        // Arrange: both clicks wait for the same locked payer.
        const { f, ports, facts, payment, actor } = await paidAgreement();
        let release = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        const holder = getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId))
                .for('update');
            await held;
        });
        await vi.waitFor(async () => expect(await lockedPayer(f.payerId)).toBe(true));

        // Act
        const clicks = [1, 2].map(() =>
            revokeSubscription({ actor, subscriptionId: f.payerId }, ports)
        );
        const settled = Promise.allSettled(clicks);
        await waitForLockWaiters(2);
        release();
        await holder;

        // Assert
        const outcomes = await settled;
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
        expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({
            reason: { reason: 'REVOCATION_STATE_NOT_ALLOWED' }
        });
        expect(await refundsOf(payment.id)).toHaveLength(1);
        expect(await statusesOf(f)).toEqual(ENDED);
        expect(facts).toHaveLength(1);
        expect(await mailsOf({ userId: f.userId, template })).toHaveLength(1);
    });

    it('waits for another end of the agreement and then refuses, with no refund', async () => {
        const { f, ports, facts, payment, actor } = await paidAgreement();
        const pending: { revoke?: Promise<unknown> } = {};
        await cancelPayerAs({
            db: getServiceTestDb(),
            payerId: f.payerId,
            cause: 'PROVIDER_CANCELLED',
            now: f.clock.now(),
            whileLocked: async () => {
                pending.revoke = revokeSubscription(
                    { actor, subscriptionId: f.payerId },
                    ports
                ).catch((error: unknown) => error);
                await waitForBlockedWriter();
            }
        });
        expect(await pending.revoke).toMatchObject({ reason: 'REVOCATION_STATE_NOT_ALLOWED' });
        expect(await refundsOf(payment.id)).toEqual([]);
        expect(facts).toEqual([]);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement.endReason).toBe('PROVIDER_CANCELLED');
    });

    it('rolls everything back when the refund cannot be requested', async () => {
        const { f, ports, facts, payment, actor } = await paidAgreement();
        // The last step fails: by then the whole balance is claimed inside the same transaction.
        const enqueue = emailOutboxModel.enqueue.bind(emailOutboxModel);
        const spy = vi.spyOn(emailOutboxModel, 'enqueue').mockImplementation(async (mail, tx) => {
            await (tx ?? getServiceTestDb()).insert(refunds).values({
                paymentId: payment.id,
                amount: payment.amount,
                reason: 'REVOCATION',
                status: 'REQUESTED'
            });
            return enqueue(mail, tx);
        });
        const before = await agreementState(f);
        const cancel = vi.spyOn(f.provider, 'cancel');
        await expect(
            revokeSubscription({ actor, subscriptionId: f.payerId }, ports)
        ).rejects.toMatchObject({ reason: 'REFUND_EXCEEDS_BALANCE' });
        spy.mockRestore();
        expect(await agreementState(f)).toEqual(before);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S36' })).toEqual([]);
        expect(await refundsOf(payment.id)).toEqual([]);
        expect(cancel).not.toHaveBeenCalled();
        expect(facts).toEqual([]);
    });

    it('a refund whose answer is lost is returned once, whatever is clicked after', async () => {
        // Arrange: the provider applies the refund, and its answer never arrives.
        const { f, ports, chargeId, payment } = await paidAgreement();
        const staff = await staffActor();
        const actor = {
            ...staff,
            permissions: [...staff.permissions, PermissionEnum.BILLING_REFUND]
        };
        const { refundId } = await revokeSubscription({ actor, subscriptionId: f.payerId }, ports);
        const refund = vi.fn(f.provider.refund.bind(f.provider));
        const lossy = new Proxy(f.provider as PaymentProvider, {
            get(target, property) {
                const value = Reflect.get(target, property, target);
                if (property === 'refund')
                    return async (input: Parameters<PaymentProvider['refund']>[0]) => {
                        await refund(input);
                        throw new PaymentProviderError({
                            code: 'UNAVAILABLE',
                            capability: 'refund',
                            message: 'lost response'
                        });
                    };
                return typeof value === 'function' ? value.bind(target) : value;
            }
        });
        const input = { actor, refundId };

        // Act
        const first = await confirmRefund(input, { clock: f.clock, provider: lossy });
        const row = async () => (await refundsOf(payment.id)).map((entry) => entry.status);
        expect(first).toMatchObject({
            outcome: 'AWAITING_PROVIDER_ANSWER',
            calls: [{ amount: 4_500_000, answered: false }]
        });
        expect(await row()).toEqual(['CONFIRMED']);
        await expect(
            confirmRefund(input, { clock: f.clock, provider: f.provider })
        ).rejects.toMatchObject({ reason: 'REFUND_NOT_OPEN' });
        const again = vi.spyOn(f.provider, 'refund');
        await retryRefundProviderCalls(input, { clock: f.clock, provider: f.provider });

        // Assert
        expect(refund).toHaveBeenCalledTimes(1);
        expect(again).not.toHaveBeenCalled();
        const read = await f.provider.readCharge({ chargeId });
        expect(read.snapshot.refunds.map((entry) => entry.amount.amountMinor)).toEqual([4_500_000]);
        expect(await row()).toEqual(['EXECUTED']);
        const [paid] = await getServiceTestDb()
            .select()
            .from(payments)
            .where(eq(payments.id, payment.id));
        expect(paid).toMatchObject({ status: 'REFUNDED', refundedAmount: 4_500_000 });
        expect(await statusesOf(f)).toEqual(ENDED);
    });
});

/** Whether another session holds the payer's row. */
async function lockedPayer(payerId: string): Promise<boolean> {
    return getServiceTestDb().transaction(async (tx) => {
        const free = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, payerId))
            .for('update', { skipLocked: true });
        return free.length === 0;
    });
}
