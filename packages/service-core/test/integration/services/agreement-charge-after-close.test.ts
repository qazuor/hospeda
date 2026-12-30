// HOS-3571 (A2.39): a charge credited on a closed agreement is kept, marked, and gives no service.
import {
    agreements,
    agreementVersions,
    coveredPeriods,
    domainEvent,
    eq,
    payments,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import {
    createPaymentReconciliationMarkPayments,
    creditedPaymentsFromLedger
} from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { runOurCancellationRetry } from '../../../src/services/billing/reconciliation/sweep/our-cancellation-retry.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { settleChargeAcrossCancellation } from '../../../src/services/billing/subscription/cancellation-crossing-charge.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import type { BeforeCancelNotice } from '../../../src/services/billing/subscription/start-subscription.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    trackSeededReconciliationRow,
    withSeededCancellationRetryInventory
} from './reconciliation-sweep-fixtures.js';
import {
    ENDED,
    endableAgreement,
    ownerActor,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import { hungPaymentsOf, markOpenedEvents } from './support/cancel-crossing-fixtures.js';
import { paymentFixture } from './support/payment-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
type Closed = 'ABANDONED' | 'CHARGE_DECLINED' | 'CANCELLED';

/** Records the cancellation decision an ending act leaves on a row. */
async function decide(payerId: string, transition: string, occurredAt: Date) {
    await getServiceTestDb().insert(domainEvent).values({
        eventType: 'subscription.provider_cancellation_decided',
        entityType: 'subscription',
        entityId: payerId,
        actorType: 'job',
        reason: transition,
        correlationId: crypto.randomUUID(),
        occurredAt
    });
}

/**
 * A closed agreement whose preapproval is still alive at the provider: the state a failed
 * provider cancellation leaves.
 */
async function closedAgreement(state: Closed, transition: string | null) {
    const f = await linkedAgreement({ lines: threeLines, state, approved: true });
    if (transition) await decide(f.payerId, transition, f.clock.now());
    f.clock.advance({ ms: DAY_MS });
    const recording = recordingPorts(f);
    const ports = {
        ...recording.ports,
        markPayments: createPaymentReconciliationMarkPayments(f.clock)
    };
    return { f, ports, coverage: recording.coverage };
}

const paymentsOf = (subscriptionId: string) =>
    getServiceTestDb().select().from(payments).where(eq(payments.subscriptionId, subscriptionId));
const periodsOf = (subscriptionId: string) =>
    getServiceTestDb()
        .select()
        .from(coveredPeriods)
        .where(eq(coveredPeriods.subscriptionId, subscriptionId));

describe('AC-5.8 a charge credited on a closed agreement', () => {
    it.each([
        ['ABANDONED', null],
        ['ABANDONED', 'S12'],
        ['CHARGE_DECLINED', 'S16'],
        ['CANCELLED', 'S36'],
        ['CANCELLED', 'S12'],
        ['CANCELLED', 'S52'],
        ['CANCELLED', null]
    ] as const)('%s with decision %s hangs on one mark to refund', async (state, transition) => {
        // Arrange
        const { f, ports, coverage } = await closedAgreement(state, transition);

        // Act
        const { recorded } = await creditedCharge(f, ports);

        // Assert
        expect(recorded).toMatchObject({
            outcome: 'CREDITED',
            crossing: { outcome: 'MARKED', subscriptionId: f.payerId, transition }
        });
        const after = await agreementState(f);
        expect(after.marks).toMatchObject([
            {
                subscriptionId: f.payerId,
                reason: 'COBRO_POSTERIOR_A_LA_BAJA',
                liftedAt: null
            }
        ]);
        const [payment, ...others] = await paymentsOf(f.payerId);
        expect(others).toEqual([]);
        expect(payment?.status).toBe('SUCCEEDED');
        expect(await hungPaymentsOf(after.marks[0]?.id ?? '')).toMatchObject([
            { paymentId: payment?.id }
        ]);
        const [opened] = await markOpenedEvents(f.payerId);
        expect(JSON.stringify(opened).includes('subscription.cancellation_transition')).toBe(
            transition !== null
        );
        // The money record is the payer's; nobody gains service.
        expect(await periodsOf(f.payerId)).toMatchObject([{ paymentId: payment?.id }]);
        for (const child of after.children) expect(await periodsOf(child.id)).toEqual([]);
        expect([after.payer, ...after.children].map((row) => row.status)).toEqual(
            Array.from({ length: 4 }, () => state)
        );
        expect(coverage).toEqual([]);
    });

    it('settling the same payment again opens nothing else', async () => {
        const { f, ports } = await closedAgreement('CANCELLED', 'S36');
        await creditedCharge(f, ports);
        const [payment] = await paymentsOf(f.payerId);
        expect(
            await settleChargeAcrossCancellation({ paymentId: payment?.id ?? '' }, ports)
        ).toEqual({ outcome: 'ALREADY_MARKED', subscriptionId: f.payerId });
        expect((await agreementState(f)).marks).toHaveLength(1);
    });
});

describe('a notice of the provider that arrives twice', () => {
    const notice = (
        chargeId: string,
        ports: Omit<Parameters<typeof recordChargeFact>[1], 'payments'>
    ) => recordChargeFact({ chargeId }, { ...ports, payments: creditedPaymentsFromLedger });

    /** An agreement with one credited charge, a day later. */
    async function paid() {
        const a = await endableAgreement();
        const ports = {
            ...a.ports,
            markPayments: createPaymentReconciliationMarkPayments(a.f.clock)
        };
        const { chargeId } = await creditedCharge(a.f, ports);
        a.f.clock.advance({ ms: DAY_MS });
        return { f: a.f, ports, chargeId };
    }

    const chargeAtProvider = (f: Awaited<ReturnType<typeof paid>>['f']) =>
        f.provider.charge({
            authorizationId: f.authorizationId,
            amount: f.amount,
            reference: f.payerId
        });

    /** Credits a charge, but the process dies before the settlement. */
    async function creditWithoutSettling(
        f: Awaited<ReturnType<typeof paid>>['f'],
        chargeId: string
    ) {
        const [row] = await getServiceTestDb()
            .insert(payments)
            .values({
                subscriptionId: f.payerId,
                amount: f.amount.amountMinor,
                currency: f.amount.currency,
                status: 'PENDING',
                provider: 'MERCADO_PAGO',
                providerFactId: chargeId,
                factAt: f.clock.now()
            })
            .returning({ id: payments.id });
        if (!row) throw new Error('Payment missing');
        const credit = await creditPayment(
            { paymentId: row.id, chargeCreatedAt: f.clock.now() },
            { clock: f.clock }
        );
        return { paymentId: row.id, credit };
    }

    it.each([
        'revoked',
        'scheduled end'
    ] as const)('%s: a payment credited while it was alive opens nothing', async (ending) => {
        // Arrange
        const { f, ports, chargeId } = await paid();
        if (ending === 'revoked')
            await revokeSubscription(
                { actor: await staffActor(), subscriptionId: f.payerId },
                ports
            );
        else {
            await cancelActiveSubscription(
                { actor: ownerActor(f.userId), subscriptionId: f.payerId },
                ports
            );
            f.clock.advance({ ms: 40 * DAY_MS });
            await getServiceTestDb().transaction((tx) =>
                serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: f.clock.now() })
            );
        }
        expect(await statusesOf(f)).toEqual(ENDED);
        f.clock.advance({ ms: DAY_MS });

        // Act
        const again = await notice(chargeId, ports);

        // Assert
        expect(again).toMatchObject({ credit: { outcome: 'ALREADY_CREDITED' } });
        expect(Object.keys(again)).not.toContain('crossing');
        expect((await agreementState(f)).marks).toEqual([]);
    });

    it('a duplicated charge, which covers no period, does not get a second mark', async () => {
        // Arrange
        const { f, ports } = await paid();
        const [first, second] = [await chargeAtProvider(f), await chargeAtProvider(f)];
        const { credit: covering } = await creditWithoutSettling(f, first.chargeId);
        const { credit: duplicate } = await creditWithoutSettling(f, second.chargeId);
        expect([covering.coverage, duplicate.coverage]).toEqual(['WRITTEN', 'DUPLICATE_MARKED']);
        f.clock.advance({ ms: DAY_MS });
        await revokeSubscription({ actor: await staffActor(), subscriptionId: f.payerId }, ports);

        // Act
        await notice(second.chargeId, ports);

        // Assert
        expect((await agreementState(f)).marks.map((mark) => mark.reason)).toEqual([
            'COBRO_DUPLICADO'
        ]);
    });

    it('a charge credited after the close is marked although its first notice settled nothing', async () => {
        // Arrange: the end commits while the provider keeps charging
        const { f, ports } = await closedAgreement('CANCELLED', 'S52');
        const { chargeId } = await chargeAtProvider(f);
        const { credit } = await creditWithoutSettling(f, chargeId);
        expect(credit.outcome).toBe('CREDITED');
        expect((await agreementState(f)).marks).toEqual([]);

        // Act
        const again = await notice(chargeId, ports);

        // Assert
        expect(again).toMatchObject({
            credit: { outcome: 'ALREADY_CREDITED' },
            crossing: { outcome: 'MARKED' }
        });
        expect((await agreementState(f)).marks).toMatchObject([
            { reason: 'COBRO_POSTERIOR_A_LA_BAJA' }
        ]);
    });

    it('a late charge is judged by its own credit, not by an earlier one of the payer', async () => {
        // Arrange: the first charge was credited while the agreement was alive
        const { f, ports } = await paid();
        await revokeSubscription({ actor: await staffActor(), subscriptionId: f.payerId }, ports);
        f.clock.advance({ ms: DAY_MS });
        const { paymentId } = await creditWithoutSettling(f, `late-${crypto.randomUUID()}`);

        // Act
        const settled = await settleChargeAcrossCancellation({ paymentId }, ports);

        // Assert
        expect(settled).toMatchObject({ outcome: 'MARKED', subscriptionId: f.payerId });
    });

    it('a charge made after a scheduled end was decided is marked also once that end arrived', async () => {
        // Arrange
        const { f, ports } = await paid();
        await cancelActiveSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );
        f.clock.advance({ ms: DAY_MS });
        const { paymentId } = await creditWithoutSettling(f, `late-${crypto.randomUUID()}`);
        f.clock.advance({ ms: 40 * DAY_MS });
        await getServiceTestDb().transaction((tx) =>
            serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: f.clock.now() })
        );
        expect(await statusesOf(f)).toEqual(ENDED);

        // Act
        const settled = await settleChargeAcrossCancellation({ paymentId }, ports);

        // Assert
        expect(settled).toMatchObject({ outcome: 'MARKED', transition: 'S11' });
    });
});

describe('AC-5.9 the old agreement charges after a new one was authorized', () => {
    it('marks the old payer and leaves the new agreement untouched', async () => {
        // Arrange
        const old = await closedAgreement('CANCELLED', 'S52');
        const current = await linkedAgreement({ lines: threeLines, userId: old.f.userId });
        const before = await agreementState(current);

        // Act
        await creditedCharge(old.f, old.ports);

        // Assert
        expect((await agreementState(old.f)).marks).toMatchObject([
            { subscriptionId: old.f.payerId, reason: 'COBRO_POSTERIOR_A_LA_BAJA' }
        ]);
        const after = await agreementState(current);
        expect(after.payer).toEqual(before.payer);
        expect(after.children).toEqual(before.children);
        expect(after.marks).toEqual([]);
        expect(await paymentsOf(current.payerId)).toEqual([]);
        expect(await periodsOf(current.payerId)).toEqual([]);
        expect(old.coverage).toEqual([]);
        const rows = await getServiceTestDb()
            .select({ status: agreementVersions.status })
            .from(agreementVersions)
            .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
            .where(eq(agreements.id, current.agreementId));
        expect(rows).toEqual([{ status: 'ACTIVE' }]);
    });
});

describe('AC-5.9 the provider cancellation of an immediate end that failed', () => {
    it('is retried with the notice of a direct cancellation', async () => {
        // Arrange
        const { f } = await closedAgreement('CANCELLED', 'S52');
        const beforeCancel = vi.fn<BeforeCancelNotice['beforeCancel']>(async () => 'SENT');
        trackSeededReconciliationRow(f.payerId);

        // Act
        const summary = await withSeededCancellationRetryInventory(() =>
            runOurCancellationRetry(
                { correlationId: crypto.randomUUID(), pageSize: 10 },
                { provider: f.provider, clock: f.clock, beforeCancelNotice: { beforeCancel } }
            )
        );

        // Assert
        expect(summary).toMatchObject({ rowsRead: 1, rowsFailed: 0 });
        expect(beforeCancel).toHaveBeenCalledTimes(1);
        expect(beforeCancel).toHaveBeenCalledWith(
            expect.objectContaining({ subscriptionId: f.payerId, kind: 'DIRECT_CANCELLATION' })
        );
        const { snapshot } = await f.provider.readAuthorization({
            authorizationId: f.authorizationId
        });
        expect(snapshot.status).toBe('cancelled');
    });
});

describe('an ordinary subscription', () => {
    it.each(['ABANDONED', 'CANCELLED'] as const)('%s by S36 stays out of scope', async (status) => {
        // Arrange
        const fixture = await paymentFixture();
        const db = getServiceTestDb();
        const subscriptionId = fixture.started.subscriptionId;
        await db.update(subscriptions).set({ status }).where(eq(subscriptions.id, subscriptionId));
        await decide(subscriptionId, 'S36', fixture.clock.now());
        const [payment] = await db
            .insert(payments)
            .values({
                subscriptionId,
                amount: 250_000,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: fixture.link.provider,
                providerFactId: `after-close-${crypto.randomUUID()}`,
                factAt: fixture.clock.now()
            })
            .returning({ id: payments.id });

        // Act
        const result = await settleChargeAcrossCancellation(
            { paymentId: payment?.id ?? '' },
            { clock: fixture.clock }
        );

        // Assert
        expect(result).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'OUT_OF_SCOPE' });
        expect(await markOpenedEvents(subscriptionId)).toEqual([]);
    });
});
