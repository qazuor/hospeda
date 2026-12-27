// HOS-3567 (A2.33): a chargeback on a scheduled agreement ends it at once (S12, AG4 CHARGEBACK).
import { emailOutboxModel, eq, payments, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { applyS12ByChargeback } from '../../../src/services/billing/subscription/service-end-s12-chargeback.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    ENDED,
    endableAgreement,
    lineVerticals,
    mailsOf,
    ownerActor,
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
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const template = 'billing.chargeback-suspension';

/** A paid agreement the customer scheduled to end; `delivered: false` leaves it uncancelled there. */
async function scheduledAgreement(input: { readonly delivered?: boolean } = {}) {
    const a = await endableAgreement(input);
    const { f } = a;
    await creditedCharge(f, a.ports);
    const [payment] = await getServiceTestDb()
        .select()
        .from(payments)
        .where(eq(payments.subscriptionId, f.payerId));
    if (!payment) throw new Error('Credited payment missing');
    await cancelActiveSubscription(
        { actor: ownerActor(f.userId), subscriptionId: f.payerId },
        a.ports
    );
    f.clock.advance({ ms: DAY_MS });
    a.facts.length = 0;
    a.coverage.length = 0;
    const successorCutter = vi.fn(async () => {
        throw new Error('An agreement has no successor');
    });
    return {
        ...a,
        payment,
        apply: () =>
            applyS12ByChargeback(
                { subscriptionId: f.payerId, paymentId: payment.id, now: f.clock.now() },
                { ...a.ports, successorCutter: { cutSuccessor: successorCutter } }
            )
    };
}

describe('S12 by a chargeback on an agreement payer', () => {
    it('ends payer, children and agreement now, and tells the customer once', async () => {
        // Arrange
        const { f, apply, payment, facts, coverage } = await scheduledAgreement();
        const cancel = vi.spyOn(f.provider, 'cancel');

        // Act
        const result = await apply();

        // Assert
        expect(result).toEqual({
            outcome: 'CANCELLED',
            subscriptionId: f.payerId,
            successorCut: 'NO_LIVE_SUCCESSOR',
            cancelledAddons: 0,
            mailEnqueued: true
        });
        const now = f.clock.now();
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement).toMatchObject({ endReason: 'CHARGEBACK', endedAt: now });
        expect(end.payer.serviceEndsAt).toEqual(now);
        expect(end.losses.map((loss) => loss.vertical).sort()).toEqual(lineVerticals);
        expect(end.marks).toEqual([]);
        expect(coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        // The principal reports no fact on this path either.
        expect(facts).toEqual([]);
        // S11 already cancelled the authorization: it is read again and not cancelled twice.
        expect(cancel).not.toHaveBeenCalled();
        const mails = await mailsOf({ userId: f.userId, template });
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({
            subscriptionId: f.payerId,
            locale: 'es',
            paymentMethod: 'CARD',
            accountUnclaimed: expect.any(Boolean),
            courtesyEnded: false,
            origin: 'CANCEL_SCHEDULED',
            agreement: {
                tradeName: 'Integration agreement',
                lines: expect.arrayContaining(
                    lineVerticals.map((vertical) => ({
                        vertical,
                        planName: 'Private plan',
                        touristVipLost: false,
                        oneTimeAddons: []
                    }))
                )
            },
            chargedBackPayment: { amountMinor: payment.amount, currency: 'ARS' }
        });
        expect('vertical' in (mails[0]?.payload as object)).toBe(false);
    });

    it('cancels at the provider after the commit when S11 could not yet', async () => {
        const { f, apply, ports } = await scheduledAgreement({ delivered: false });
        ports.beforeCancelNotice.beforeCancel = async () => 'SENT';
        const seenAtCancel: unknown[] = [];
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (input) => {
            seenAtCancel.push(await statusesOf(f));
            return realCancel(input);
        });
        await apply();
        expect(seenAtCancel).toEqual([ENDED]);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });
    });

    it('a provider failure after the commit undoes nothing', async () => {
        const { f, apply } = await scheduledAgreement();
        vi.spyOn(f.provider, 'readAuthorization').mockRejectedValue(new Error('provider down'));
        expect((await apply()).outcome).toBe('CANCELLED');
        expect(await statusesOf(f)).toEqual(ENDED);
    });

    it('a repeated chargeback changes nothing', async () => {
        const { f, apply, coverage } = await scheduledAgreement();
        await apply();
        const before = await agreementState(f);
        coverage.length = 0;
        f.clock.advance({ ms: DAY_MS });
        expect(await apply()).toEqual({
            outcome: 'ALREADY_CANCELLED',
            subscriptionId: f.payerId
        });
        expect(await agreementState(f)).toEqual(before);
        expect(coverage).toEqual([]);
    });

    it('a chargeback landing during a reactivation to ACTIVE ends nothing', async () => {
        // Arrange: another connection holds the payer and leaves it ACTIVE, as S7 does.
        const { f, apply } = await scheduledAgreement();
        const pending: { apply?: ReturnType<typeof apply> } = {};
        await getServiceTestDb().transaction(async (tx) => {
            for (const id of [f.payerId, ...f.childIds])
                await tx
                    .update(subscriptions)
                    .set({ status: 'ACTIVE', serviceEndsAt: null })
                    .where(eq(subscriptions.id, id));
            pending.apply = apply();
            await waitForBlockedWriter();
        });
        expect(await pending.apply).toEqual({
            outcome: 'NOT_APPLICABLE',
            subscriptionId: f.payerId
        });
        const state = await agreementState(f);
        expect([state.payer.status, state.agreement]).toEqual(['ACTIVE', 'ACTIVE']);
        expect(await mailsOf({ userId: f.userId, template })).toEqual([]);
    });

    it('waits for another end of the agreement and then writes nothing', async () => {
        const { f, apply, coverage } = await scheduledAgreement();
        const pending: { apply?: ReturnType<typeof apply> } = {};
        const db = getServiceTestDb();
        await cancelPayerAs({
            db,
            payerId: f.payerId,
            cause: 'CUSTOMER_CANCELLED',
            now: f.clock.now(),
            whileLocked: async () => {
                pending.apply = apply();
                await waitForBlockedWriter();
            }
        });
        expect((await pending.apply)?.outcome).toBe('ALREADY_CANCELLED');
        expect((await readAgreementEnd(db, f)).agreement.endReason).toBe('CUSTOMER_CANCELLED');
        expect(coverage).toEqual([]);
        expect(await mailsOf({ userId: f.userId, template })).toEqual([]);
    });

    it('a MANUAL payer has no card charge to dispute', async () => {
        const { ports, payment } = await scheduledAgreement();
        const db = getServiceTestDb();
        const manual = await db.transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'CANCEL_SCHEDULED' })
        );
        const before = await agreementState(manual);
        const result = await applyS12ByChargeback(
            { subscriptionId: manual.payerId, paymentId: payment.id, now: ports.clock.now() },
            { ...ports, successorCutter: { cutSuccessor: vi.fn() } }
        );
        const after = await agreementState(manual);
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED', serviceEndsAt: null })
            .where(eq(subscriptions.userId, manual.userId));
        expect(result.outcome).toBe('NOT_APPLICABLE');
        expect(after).toEqual(before);
    });

    it('a terminal child is marked and does not stop the end', async () => {
        const { f, apply } = await scheduledAgreement();
        const [terminal = ''] = f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: terminal, status: 'ABANDONED' });
        await apply();
        const state = await agreementState(f);
        expect(state.agreement).toBe('ENDED');
        expect(state.marks).toEqual([
            expect.objectContaining({ subscriptionId: terminal, liftedAt: null })
        ]);
    });

    it('rolls payer, children, agreement and mail back together', async () => {
        const { f, apply } = await scheduledAgreement();
        const enqueue = emailOutboxModel.enqueue.bind(emailOutboxModel);
        const spy = vi.spyOn(emailOutboxModel, 'enqueue').mockImplementation(async (...args) => {
            await enqueue(...args);
            throw new Error('outbox down');
        });
        const before = await agreementState(f);
        await expect(apply()).rejects.toThrow('outbox down');
        spy.mockRestore();
        expect(await agreementState(f)).toEqual(before);
    });
});
