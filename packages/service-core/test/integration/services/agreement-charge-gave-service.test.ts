// AC-5.8: once an agreement ended, a charge that gave no service goes back; one that did does not.
import {
    and,
    domainEvent,
    eq,
    payments,
    reconciliationMarkPayments,
    reconciliationMarks,
    refunds,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import {
    createPaymentReconciliationMarkPayments,
    creditedPaymentsFromLedger
} from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { settleChargeAcrossCancellation } from '../../../src/services/billing/subscription/cancellation-crossing-charge.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    ENDED,
    endableAgreement,
    noAddonPorts,
    ownerActor,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    creditedCharge,
    type linkedAgreement,
    rejectedCycle,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { suspendedAgreement } from './support/agreement-suspended-fixtures.js';
import { paymentFixture } from './support/payment-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
type Agreement = Awaited<ReturnType<typeof linkedAgreement>>;

/** The acts that end an agreement, and the notices of the provider, over one fixture. */
function actsOf(a: Pick<Awaited<ReturnType<typeof endableAgreement>>, 'ports'> & { f: Agreement }) {
    const { f } = a;
    const ports = {
        ...a.ports,
        payments: creditedPaymentsFromLedger,
        markPayments: createPaymentReconciliationMarkPayments(f.clock)
    };
    const later = (days = 1) => f.clock.advance({ ms: days * DAY_MS });
    const own = () => ({ actor: ownerActor(f.userId), subscriptionId: f.payerId });
    return {
        f,
        ports,
        later,
        charge: async () =>
            (
                await f.provider.charge({
                    authorizationId: f.authorizationId,
                    amount: f.amount,
                    reference: f.payerId
                })
            ).chargeId,
        notice: (chargeId: string) => recordChargeFact({ chargeId }, ports),
        settle: (paymentId: string) => settleChargeAcrossCancellation({ paymentId }, ports),
        cancelNow: () => cancelDirectSubscription(own(), ports),
        schedule: () => cancelActiveSubscription(own(), ports),
        revoke: async () =>
            revokeSubscription({ actor: await staffActor(), subscriptionId: f.payerId }, ports),
        /** Lets the scheduled end arrive. */
        serviceEnds: async () => {
            later(400);
            await getServiceTestDb().transaction((tx) =>
                serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: f.clock.now() })
            );
            expect(await statusesOf(f)).toEqual(ENDED);
        }
    };
}
const setup = async (input: Parameters<typeof endableAgreement>[0] = {}) =>
    actsOf(await endableAgreement(input));

/** Credits a charge and stops there: the process died before any act decided on it. */
async function creditOnly(
    f: { readonly payerId: string } & Pick<Agreement, 'amount' | 'clock'>,
    factAt = f.clock.now(),
    coverage = 'WRITTEN'
) {
    const [row] = await getServiceTestDb()
        .insert(payments)
        .values({
            subscriptionId: f.payerId,
            amount: f.amount.amountMinor,
            currency: f.amount.currency,
            status: 'PENDING',
            provider: 'MERCADO_PAGO',
            providerFactId: `unsettled-${crypto.randomUUID()}`,
            factAt
        })
        .returning({ id: payments.id });
    if (!row) throw new Error('Payment missing');
    const credit = await creditPayment(
        { paymentId: row.id, chargeCreatedAt: factAt },
        { clock: f.clock }
    );
    expect(credit).toEqual({ outcome: 'CREDITED', coverage });
    return row.id;
}

/** The reasons of the marks a payment hangs from. */
async function marksOf(paymentId: string) {
    const rows = await getServiceTestDb()
        .select({ reason: reconciliationMarks.reason })
        .from(reconciliationMarkPayments)
        .innerJoin(
            reconciliationMarks,
            eq(reconciliationMarks.id, reconciliationMarkPayments.markId)
        )
        .where(eq(reconciliationMarkPayments.paymentId, paymentId));
    return rows.map((row) => row.reason);
}
async function paymentOf(chargeId: string) {
    const [row] = await getServiceTestDb()
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.providerFactId, chargeId));
    if (!row) throw new Error('Payment missing');
    return row.id;
}
/** How the record says a payment gave service, one entry per event written. */
async function servedBy(paymentId: string) {
    const rows = await getServiceTestDb()
        .select({ reason: domainEvent.reason })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.entityId, paymentId),
                eq(domainEvent.eventType, 'agreement_payment.gave_service')
            )
        );
    return rows.map((row) => row.reason);
}
const TO_REFUND = ['COBRO_POSTERIOR_A_LA_BAJA'];
const OUT_OF_SCOPE = { outcome: 'NOT_APPLICABLE', reason: 'OUT_OF_SCOPE' };

describe('a charge that gave no service is marked once the agreement ends', () => {
    it('credited while suspended with a paused authorization, then S23, end to end', async () => {
        // Arrange: the first notice credits, but S7 cannot decide on a paused authorization
        const a = await setup({ state: 'SUSPENDED' });
        const chargeId = await a.charge();
        await a.f.provider.pause({ authorizationId: a.f.authorizationId });
        expect(await a.notice(chargeId)).toMatchObject({
            credit: { outcome: 'CREDITED' },
            reactivation: { reason: 'UNDECIDABLE_AUTHORIZATION' }
        });
        a.later();
        await a.cancelNow();
        expect(await statusesOf(a.f)).toEqual(ENDED);

        // Act
        const second = await a.notice(chargeId);
        const third = await a.notice(chargeId);

        // Assert
        expect(second).toMatchObject({ crossing: { outcome: 'MARKED', transition: 'S23' } });
        expect(third).toMatchObject({ crossing: { outcome: 'ALREADY_MARKED' } });
        const paymentId = await paymentOf(chargeId);
        expect(await marksOf(paymentId)).toEqual(TO_REFUND);
        expect(await servedBy(paymentId)).toEqual([]);
    });

    it.each([
        ['SUSPENDED', 'S23'],
        ['GRACE', 'S24']
    ] as const)('credited in %s without returning it, then %s', async (state, transition) => {
        const a = await setup({ state });
        const paymentId = await creditOnly(a.f);
        a.later();
        await a.cancelNow();
        expect(await a.settle(paymentId)).toMatchObject({ outcome: 'MARKED', transition });
        expect(await marksOf(paymentId)).toEqual(TO_REFUND);
    });

    it('charged before a scheduled end whose extension was lost, then S12', async () => {
        // Arrange
        const a = await setup();
        await creditedCharge(a.f, a.ports);
        a.later(27);
        const factAt = a.f.clock.now();
        a.later(0.01);
        await a.schedule();
        a.later(0.01);
        const paymentId = await creditOnly(a.f, factAt);
        await a.serviceEnds();

        // Act + Assert
        expect(await a.settle(paymentId)).toMatchObject({ outcome: 'MARKED', transition: 'S11' });
        expect(await marksOf(paymentId)).toEqual(TO_REFUND);
    });

    it('credited while suspended and overtaken by the payment that did reactivate', async () => {
        // Arrange: nobody decided on the first payment; the second one brings the agreement back
        const s = await suspendedAgreement({ cancelAuthorization: false });
        const a = actsOf({ f: s.f, ports: { ...s.ports, ...noAddonPorts } });
        const overtaken = await creditOnly(a.f);
        s.approveRetry();
        expect(await s.notice()).toMatchObject({ reactivation: { outcome: 'REACTIVATED' } });
        a.f.clock.advance({ ms: 11 * DAY_MS });
        await a.schedule();

        // Act + Assert: its period moves no date, and that is not service
        expect(await a.settle(overtaken)).toMatchObject({ outcome: 'NOT_EXTENDED' });
        await a.serviceEnds();
        expect(await a.settle(overtaken)).toMatchObject({ outcome: 'MARKED' });
        expect(await servedBy(overtaken)).toEqual([]);
        expect(await servedBy(await paymentOf(s.chargeId))).toEqual(['S7']);
    });
});

describe('a charge that gave service opens nothing when its notice is repeated', () => {
    it('credited in force, then the agreement was suspended by a later cycle and S23', async () => {
        // Arrange
        const s = await suspendedAgreement();
        const a = actsOf({ f: s.f, ports: { ...s.ports, ...noAddonPorts } });
        const [first] = await getServiceTestDb()
            .select({ id: payments.id })
            .from(payments)
            .where(and(eq(payments.subscriptionId, a.f.payerId), eq(payments.status, 'SUCCEEDED')));
        if (!first) throw new Error('First payment missing');
        await a.cancelNow();
        expect(await statusesOf(a.f)).toEqual(ENDED);

        // Act + Assert
        expect(await a.settle(first.id)).toEqual(OUT_OF_SCOPE);
        expect(await marksOf(first.id)).toEqual([]);
        expect(await servedBy(first.id)).toEqual(['ACTIVE']);
    });

    it('credited while its agreement was still pending, which was activated after', async () => {
        // Arrange
        const a = await setup({ state: 'PENDING', approved: true });
        const paymentId = await creditOnly(a.f);
        expect(
            await activateAgreementPayer(
                { subscriptionId: a.f.payerId, now: a.f.clock.now() },
                a.ports
            )
        ).toMatchObject({ activated: true });
        a.later();
        await a.schedule();
        await a.serviceEnds();

        // Act + Assert
        expect(await a.settle(paymentId)).toEqual(OUT_OF_SCOPE);
        expect(await servedBy(paymentId)).toEqual(['ACTIVE']);
    });

    it('returned the agreement from grace (S5), then a scheduled end', async () => {
        const g = await rejectedCycle({ approveOnAttempt: 2 });
        const a = actsOf({ f: g.f, ports: { ...g.ports, ...noAddonPorts } });
        await g.notice();
        g.approveRetry();
        expect(await g.notice()).toMatchObject({ exit: { outcome: 'REACTIVATED' } });
        a.f.clock.advance({ ms: 11 * DAY_MS });
        await a.schedule();
        await a.serviceEnds();
        expect(Object.keys(await g.notice())).not.toContain('crossing');
        const paymentId = await paymentOf(g.chargeId);
        expect(await marksOf(paymentId)).toEqual([]);
        expect(await servedBy(paymentId)).toEqual(['S5']);
    });

    it.each([
        false,
        true
    ])('returned the agreement from suspension (S7), authorization cancelled: %s', async (cancelAuthorization) => {
        const s = await suspendedAgreement({ cancelAuthorization });
        const a = actsOf({ f: s.f, ports: { ...s.ports, ...noAddonPorts } });
        s.approveRetry();
        expect(await s.notice()).toMatchObject({ reactivation: { outcome: 'REACTIVATED' } });
        if (!cancelAuthorization) {
            a.f.clock.advance({ ms: 11 * DAY_MS });
            await a.schedule();
        }
        await a.serviceEnds();
        expect(Object.keys(await s.notice())).not.toContain('crossing');
        const paymentId = await paymentOf(s.chargeId);
        expect(await marksOf(paymentId)).toEqual([]);
        expect(await servedBy(paymentId)).toEqual(['S7']);
    });

    it('moved a scheduled end (S51), also when the notice repeats before that end', async () => {
        // Arrange
        const a = await setup();
        await creditedCharge(a.f, a.ports);
        a.later(31);
        const chargeId = await a.charge();
        a.later(0.01);
        await a.schedule();
        expect(await a.notice(chargeId)).toMatchObject({ crossing: { outcome: 'EXTENDED' } });
        expect(await servedBy(await paymentOf(chargeId))).toEqual(['S51']);
        expect(await a.notice(chargeId)).toMatchObject({ crossing: { outcome: 'NOT_EXTENDED' } });
        await a.serviceEnds();

        // Act + Assert
        expect(Object.keys(await a.notice(chargeId))).not.toContain('crossing');
        const paymentId = await paymentOf(chargeId);
        expect(await marksOf(paymentId)).toEqual([]);
        expect(await servedBy(paymentId)).toEqual(['S51']);
    });

    it('paid an earlier cycle than the last one, and was credited after the scheduled end was decided', async () => {
        const a = await setup();
        const factAt = a.f.clock.now();
        a.later(31);
        const later = await creditOnly(a.f);
        a.later(0.01);
        await a.schedule();
        const paymentId = await creditOnly(a.f, factAt);
        expect(await a.settle(paymentId)).toMatchObject({ outcome: 'NOT_EXTENDED' });
        await a.serviceEnds();
        expect(await a.settle(paymentId)).toEqual(OUT_OF_SCOPE);
        expect(await servedBy(paymentId)).toEqual(['S51']);
        expect(await servedBy(later)).toEqual(['ACTIVE']);
    });
});

describe('a charge that gave no service and S36 already returns', () => {
    /** Charged after a scheduled end, never settled; then staff revokes and refunds that charge. */
    async function revokedOverLateCharge() {
        const a = await setup();
        await creditedCharge(a.f, a.ports);
        a.later();
        await a.schedule();
        a.later();
        const paymentId = await creditOnly(a.f);
        a.later();
        await a.revoke();
        const rows = await getServiceTestDb()
            .select()
            .from(refunds)
            .where(eq(refunds.paymentId, paymentId));
        expect(rows).toMatchObject([{ amount: a.f.amount.amountMinor, reason: 'REVOCATION' }]);
        return { a, paymentId };
    }
    const changeRefund = (paymentId: string, set: Partial<typeof refunds.$inferInsert>) =>
        getServiceTestDb().update(refunds).set(set).where(eq(refunds.paymentId, paymentId));

    it('is not marked again', async () => {
        const { a, paymentId } = await revokedOverLateCharge();
        expect(await a.settle(paymentId)).toEqual(OUT_OF_SCOPE);
        expect(await marksOf(paymentId)).toEqual([]);
        expect(await servedBy(paymentId)).toEqual([]);
    });

    it.each([
        ['failed', { status: 'FAILED' }],
        ['covers only a part', { amount: 1 }]
    ] as const)('is marked when that refund %s', async (_case, set) => {
        const { a, paymentId } = await revokedOverLateCharge();
        await changeRefund(paymentId, set);
        expect(await a.settle(paymentId)).toMatchObject({ outcome: 'MARKED' });
        expect(await marksOf(paymentId)).toEqual(TO_REFUND);
    });
});

describe('a duplicate charge of a period already paid', () => {
    it('keeps its own mark after the scheduled end, and never counts as service', async () => {
        const a = await setup();
        await creditOnly(a.f);
        const duplicate = await creditOnly(a.f, a.f.clock.now(), 'DUPLICATE_MARKED');
        expect(await servedBy(duplicate)).toEqual([]);
        expect(await marksOf(duplicate)).toEqual(['COBRO_DUPLICADO']);
        a.later();
        await a.schedule();
        await a.serviceEnds();
        expect(await a.settle(duplicate)).toMatchObject({ outcome: 'ALREADY_MARKED' });
        expect(await servedBy(duplicate)).toEqual([]);
        expect(await marksOf(duplicate)).toEqual(['COBRO_DUPLICADO']);
    });
});

describe('an ordinary subscription', () => {
    it('keeps no such record, and S23 returns what it credited, duplicates included', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const db = getServiceTestDb();
        const payerId = fixture.started.subscriptionId;
        const clock = agreementClock(fixture.clock.now());
        const payer = {
            payerId,
            clock,
            amount: { amountMinor: 250_000, currency: 'ARS' as const }
        };
        const paid = await creditOnly(payer);
        const duplicated = await creditOnly(payer, clock.now(), 'DUPLICATE_MARKED');
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, payerId));
        await db.insert(domainEvent).values({
            eventType: 'subscription.provider_cancellation_decided',
            entityType: 'subscription',
            entityId: payerId,
            actorType: 'job',
            reason: 'S23',
            correlationId: crypto.randomUUID(),
            occurredAt: clock.now()
        });

        // Act + Assert
        for (const paymentId of [paid, duplicated]) {
            expect(await settleChargeAcrossCancellation({ paymentId }, { clock })).toMatchObject({
                outcome: 'MARKED',
                transition: 'S23'
            });
            expect(await servedBy(paymentId)).toEqual([]);
        }
        expect((await marksOf(duplicated)).sort()).toEqual(['COBRO_DUPLICADO', ...TO_REFUND]);
    });
});
