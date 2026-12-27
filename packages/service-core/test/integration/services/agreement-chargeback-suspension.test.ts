// HOS-3564 (A2.28): a chargeback suspends the whole agreement at once (S6, S46 CHARGEBACK).
import { and, asc, eq, payments, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { AddonOrphanhoodPorts } from '../../../src/services/billing/addon/addon-orphanhood-ports.js';
import {
    createPaymentReconciliationMarkPayments,
    creditedPaymentsFromLedger
} from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import type { ComplementPolicyPorts } from '../../../src/services/billing/subscription/complement-ports.js';
import { suspendForChargeback } from '../../../src/services/billing/subscription/suspend-for-chargeback.service.js';
import { writeChargebackSuspension } from '../../../src/services/billing/subscription/suspend-for-chargeback-write.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { lineVerticals, mailsOf, statusesOf } from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    rejectedCycle,
    retireAgreements,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const template = 'billing.chargeback-suspension';
const all = (status: string) => [...Array.from({ length: 4 }, () => status), 'ACTIVE', 'ACTIVE'];

const unexpected = async (): Promise<never> => {
    throw new Error('An agreement has no add-ons');
};
const orphanhood = new Proxy({} as AddonOrphanhoodPorts, {
    get: (_target, property) => (property === 'listing' ? unexpected : unexpected())
});

/** A paid agreement whose paid month was charged back; in grace, a later month was rejected first. */
async function disputedAgreement(
    input: { readonly from?: 'ACTIVE' | 'GRACE_PERIOD'; readonly delivered?: boolean } = {}
) {
    const { from = 'ACTIVE', delivered = true } = input;
    const beforeCancelNotice = outboxBeforeCancelNotice({ deliver: delivered });
    const a = await rejectedCycle({ beforeCancelNotice });
    if (from === 'GRACE_PERIOD') await a.notice();
    const [payment] = await getServiceTestDb()
        .select()
        .from(payments)
        .where(and(eq(payments.subscriptionId, a.f.payerId), eq(payments.status, 'SUCCEEDED')))
        .orderBy(asc(payments.factAt));
    if (!payment) throw new Error('Credited payment missing');
    await a.f.provider.chargeBack({ chargeId: payment.providerFactId });
    a.f.clock.advance({ ms: 3_600_000 });
    a.facts.length = 0;
    a.coverage.length = 0;
    const addonPolicy = vi.fn(unexpected);
    const complements: ComplementPolicyPorts = { addonPolicy, listing: unexpected };
    const cancel = vi.spyOn(a.f.provider, 'cancel');
    const suspend = () =>
        suspendForChargeback(
            {
                subscriptionId: a.f.payerId,
                paymentId: payment.id,
                occurrenceId: `chargeback:${payment.id}`
            },
            { ...a.ports, orphanhood, complements }
        );
    return { ...a, payment, cancel, suspend };
}

describe('AC-6.3 a chargeback on an agreement payer', () => {
    it.each([
        'ACTIVE',
        'GRACE_PERIOD'
    ] as const)('from %s suspends payer and children at once', async (from) => {
        // Arrange
        const a = await disputedAgreement({ from });
        expect(await statusesOf(a.f)).toEqual(all(from));

        // Act
        const result = await a.suspend();

        // Assert
        expect(result).toMatchObject({
            outcome: 'SUSPENDED',
            subscriptionId: a.f.payerId,
            cancelCall: 'SENT'
        });
        expect(result).not.toHaveProperty('complements');
        expect(await statusesOf(a.f)).toEqual(all('SUSPENDED'));
        const state = await agreementState(a.f);
        expect(state.losses.map((loss) => loss.vertical).sort()).toEqual(lineVerticals);
        expect(state.marks).toEqual([]);
        expect(a.coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        expect(a.cancel).toHaveBeenCalledExactlyOnceWith({
            authorizationId: a.f.authorizationId
        });
        // A chargeback publishes no fact, as for a principal.
        expect(a.facts).toEqual([]);
        const mails = await mailsOf({ userId: a.f.userId, template });
        expect(mails.map((mail) => mail.payload)).toEqual([
            {
                subscriptionId: a.f.payerId,
                locale: 'es',
                accountUnclaimed: false,
                paymentMethod: 'CARD',
                courtesyEnded: false,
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
                chargedBackPayment: expect.objectContaining({
                    amountMinor: a.payment.amount,
                    currency: 'ARS'
                })
            }
        ]);
    });

    it('a repeated chargeback changes nothing', async () => {
        const a = await disputedAgreement();
        await a.suspend();
        const before = await agreementState(a.f);
        expect(await a.suspend()).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_IN_ORIGIN' });
        expect(await agreementState(a.f)).toEqual(before);
        expect(a.coverage).toHaveLength(3);
    });

    it.each([
        ['NOTICE_NOT_SENT', false],
        ['CANCEL_FAILED', true]
    ] as const)('deferred by %s, nobody loses access', async (reason, delivered) => {
        const a = await disputedAgreement({ delivered });
        if (delivered) a.cancel.mockRejectedValue(new Error('provider down'));
        expect(await a.suspend()).toMatchObject({ outcome: 'DEFERRED', reason });
        expect(await statusesOf(a.f)).toEqual(all('ACTIVE'));
        expect((await agreementState(a.f)).losses).toEqual([]);
        expect(a.coverage).toEqual([]);
    });

    it('a drifted child is marked and the others are suspended', async () => {
        const a = await disputedAgreement();
        const [drifted = ''] = a.f.childIds;
        await driftChild({
            tx: getServiceTestDb(),
            childId: drifted,
            status: 'PENDING_AUTHORIZATION'
        });
        await a.suspend();
        const state = await agreementState(a.f);
        expect(state.payer.status).toBe('SUSPENDED');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'PENDING_AUTHORIZATION' : 'SUSPENDED');
        expect(state.marks.map((mark) => mark.subscriptionId)).toEqual([drifted]);
        expect(a.coverage).toHaveLength(2);
    });

    it('a write that fails half way suspends nobody', async () => {
        const a = await disputedAgreement();
        const propagation = await import(
            '../../../src/services/billing/agreement/propagate-payer-transition.js'
        );
        vi.spyOn(propagation, 'propagatePayerTransition').mockRejectedValueOnce(
            new Error('propagation down')
        );
        await expect(a.suspend()).rejects.toThrow('propagation down');
        vi.restoreAllMocks();
        expect(await statusesOf(a.f)).toEqual(all('ACTIVE'));
        expect(a.coverage).toEqual([]);
    });

    it('two connections suspend it once', async () => {
        // Arrange
        const a = await disputedAgreement();
        const now = a.f.clock.now();
        const write = () =>
            writeChargebackSuspension({
                subscriptionId: a.f.payerId,
                origin: 'ACTIVE',
                now,
                readAt: now,
                clock: a.f.clock,
                orphanhood
            });
        let racing: Promise<Awaited<ReturnType<typeof write>>[]> | undefined;

        // Act
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, a.f.payerId))
                .for('update');
            racing = Promise.all([write(), write()]);
            await waitForLockWaiters(2);
        });

        // Assert
        const kinds = ((await racing) ?? []).map((result) => result.kind);
        expect(kinds.filter((kind) => kind === 'SUSPENDED')).toHaveLength(1);
        expect(await statusesOf(a.f)).toEqual(all('SUSPENDED'));
        expect((await agreementState(a.f)).losses).toHaveLength(3);
    });
});

describe('what does not bring a disputed agreement back', () => {
    it.each([
        'ACTIVE',
        'GRACE_PERIOD'
    ] as const)('from %s, reading the disputed charge again', async (from) => {
        // Arrange
        const a = await disputedAgreement({ from });
        const { payer: origin } = await agreementState(a.f);
        await a.suspend();
        a.coverage.length = 0;

        // Act
        const result = await recordChargeFact(
            { chargeId: a.payment.providerFactId },
            { ...a.ports, markPayments: createPaymentReconciliationMarkPayments(a.f.clock) }
        );

        // Assert: S7 measures the unpaid period from this anchor, later than the disputed month.
        expect(result.outcome).toBe('CHARGEBACK_DETECTED');
        const { payer } = await agreementState(a.f);
        expect(await statusesOf(a.f)).toEqual(all('SUSPENDED'));
        const anchor = from === 'ACTIVE' ? a.f.clock.now() : origin.graceStartedAt;
        expect(payer.graceStartedAt).toEqual(anchor);
        expect(payer.graceStartedAt?.getTime()).toBeGreaterThan(a.payment.factAt.getTime());
        expect(a.coverage).toEqual([]);
    });

    it('a late notice of an earlier month that was paid and not disputed', async () => {
        // Arrange: two paid months, the second one is charged back.
        const f = await linkedAgreement({ lines: threeLines });
        const recording = recordingPorts({
            ...f,
            beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
        });
        const earlier = await creditedCharge(f, recording.ports);
        f.clock.advance({ ms: 31 * 86_400_000 });
        const disputed = await creditedCharge(f, recording.ports);
        await f.provider.chargeBack({ chargeId: disputed.chargeId });
        const [payment] = await getServiceTestDb()
            .select()
            .from(payments)
            .where(eq(payments.providerFactId, disputed.chargeId));
        f.clock.advance({ ms: 3_600_000 });
        await suspendForChargeback(
            {
                subscriptionId: f.payerId,
                paymentId: payment?.id ?? '',
                occurrenceId: `chargeback:${payment?.id}`
            },
            { ...recording.ports, orphanhood }
        );
        expect(await statusesOf(f)).toEqual(all('SUSPENDED'));
        recording.coverage.length = 0;

        // Act
        const result = await recordChargeFact(
            { chargeId: earlier.chargeId },
            { ...recording.ports, payments: creditedPaymentsFromLedger }
        );

        // Assert: S7 evaluates the payer, and that month was already paid before the anchor.
        expect(result).toMatchObject({
            outcome: 'CREDITED',
            reactivation: { outcome: 'CONDITION_FAILED', failedCondition: 4 }
        });
        expect(await statusesOf(f)).toEqual(all('SUSPENDED'));
        expect(recording.coverage).toEqual([]);
    });
});
