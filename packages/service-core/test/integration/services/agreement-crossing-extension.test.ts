// HOS-3577 (A2.38): a charge that crosses the cancellation moves the whole agreement's end (S51).
import { eq, reconciliationMarks, subscriptions } from '@repo/db';
import type { VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { resolveSubscriptionSources } from '../../../src/services/billing/coverage/subscription-sources.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    endableAgreement,
    lineVerticals,
    ownerActor,
    SCHEDULED,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
/** One paid cycle, and a second one charged the day it starts. */
const cycles = {
    monthly: {
        days: 31,
        paidEnd: '2027-01-26T12:00:00.000Z',
        movedEnd: '2027-02-26T12:00:00.000Z'
    },
    annual: { days: 365, paidEnd: '2027-12-26T12:00:00.000Z', movedEnd: '2028-12-26T12:00:00.000Z' }
} as const;

/** The first cycle is credited; the second is charged at the provider and its notice is late. */
async function lateSecondCharge(cycle: keyof typeof cycles = 'monthly') {
    const a = await endableAgreement({ cycle });
    const { f } = a;
    await creditedCharge(f, a.ports);
    f.clock.advance({ ms: cycles[cycle].days * DAY_MS });
    const { chargeId } = await f.provider.charge({
        authorizationId: f.authorizationId,
        amount: f.amount,
        reference: f.payerId
    });
    f.clock.advance({ ms: 60_000 });
    a.facts.length = 0;
    a.coverage.length = 0;
    const ports = { ...a.ports, payments: creditedPaymentsFromLedger };
    return {
        ...a,
        cancel: () =>
            cancelActiveSubscription(
                { actor: ownerActor(f.userId), subscriptionId: f.payerId },
                a.ports
            ),
        arrive: () => recordChargeFact({ chargeId }, ports)
    };
}

type Fixture = Awaited<ReturnType<typeof lateSecondCharge>>;

async function endsOf(a: Fixture) {
    const { payer, children } = await agreementState(a.f);
    return [payer, ...children].map((row) => row.serviceEndsAt?.toISOString());
}

/** Until when each vertical of the customer is covered. */
async function coveredUntil(a: Fixture) {
    const untils: unknown[] = [];
    for (const vertical of lineVerticals) {
        const { sources } = await resolveSubscriptionSources({
            userId: a.f.userId,
            vertical: vertical as VerticalValue as Parameters<
                typeof resolveSubscriptionSources
            >[0]['vertical'],
            ports: { clock: a.f.clock, payments: creditedPaymentsFromLedger },
            tx: getServiceTestDb()
        });
        untils.push(...sources.map((source) => source.until));
    }
    return untils;
}

const times = <T>(count: number, value: T) => Array.from({ length: count }, () => value);

describe('AC-6.7 a charge made before the cancellation arrives after it', () => {
    it.each([
        'monthly',
        'annual'
    ] as const)('%s: payer, children and coverage move together', async (cycle) => {
        // Arrange
        const { paidEnd, movedEnd } = cycles[cycle];
        const a = await lateSecondCharge(cycle);
        await a.cancel();
        expect(await endsOf(a)).toEqual(times(4, paidEnd));
        a.facts.length = 0;
        a.coverage.length = 0;

        // Act
        const result = await a.arrive();

        // Assert
        expect(result).toMatchObject({
            outcome: 'CREDITED',
            crossing: {
                outcome: 'EXTENDED',
                previousServiceEndsAt: new Date(paidEnd),
                serviceEndsAt: new Date(movedEnd)
            }
        });
        expect(await statusesOf(a.f)).toEqual(SCHEDULED);
        expect(await endsOf(a)).toEqual(times(4, movedEnd));
        expect(await coveredUntil(a)).toEqual(times(3, new Date(movedEnd)));
        const state = await agreementState(a.f);
        expect(state.losses).toEqual([]);
        expect(state.marks).toEqual([]);
        expect(a.coverage.map((event) => [event.vertical, event.change]).sort()).toEqual(
            lineVerticals.map((vertical) => [vertical, 'CHANGED'])
        );
    });

    it('the date is the same when the charge arrives first', async () => {
        const a = await lateSecondCharge();
        await a.arrive();
        await a.cancel();
        expect(await endsOf(a)).toEqual(times(4, cycles.monthly.movedEnd));
    });

    it('a second notice of the same charge moves nothing again', async () => {
        const a = await lateSecondCharge();
        await a.cancel();
        await a.arrive();
        const before = await agreementState(a.f);
        a.coverage.length = 0;
        a.f.clock.advance({ ms: DAY_MS });
        const again = await a.arrive();
        expect(again).toMatchObject({ crossing: { outcome: 'NOT_EXTENDED' } });
        expect(await agreementState(a.f)).toEqual(before);
        expect(a.coverage).toEqual([]);
    });

    it('a child that already has the new date is not written', async () => {
        // Arrange
        const a = await lateSecondCharge();
        await a.cancel();
        a.coverage.length = 0;
        const [ahead = ''] = a.f.childIds;
        const [before] = await getServiceTestDb()
            .update(subscriptions)
            .set({ serviceEndsAt: new Date(cycles.monthly.movedEnd) })
            .where(eq(subscriptions.id, ahead))
            .returning();

        // Act
        await a.arrive();

        // Assert
        const { children } = await agreementState(a.f);
        expect(children.find((child) => child.id === ahead)).toEqual(before);
        expect(await endsOf(a)).toEqual(times(4, cycles.monthly.movedEnd));
        expect(a.coverage).toHaveLength(2);
    });
});

describe('a charge made after the cancellation', () => {
    it('moves no date and is left for a person to refund', async () => {
        // Arrange
        const a = await lateSecondCharge();
        await a.arrive();
        await a.cancel();
        const before = await endsOf(a);
        const [payer] = await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, a.f.payerId));
        expect(payer?.status).toBe('CANCEL_SCHEDULED');
        a.f.clock.advance({ ms: DAY_MS });
        const { chargeId } = await a.f.provider.declineCharge({
            authorizationId: a.f.authorizationId,
            declineReason: null
        });
        const read = await a.f.provider.readCharge({ chargeId });
        const readCharge = a.f.provider.readCharge.bind(a.f.provider);
        a.f.provider.readCharge = async (input) =>
            input.chargeId === chargeId
                ? {
                      ...(await readCharge(input)),
                      snapshot: { ...read.snapshot, status: 'approved' }
                  }
                : readCharge(input);

        // Act
        const result = await recordChargeFact(
            { chargeId },
            { ...a.ports, payments: creditedPaymentsFromLedger }
        );

        // Assert
        expect(result).toMatchObject({ crossing: { outcome: 'MARKED', transition: 'S11' } });
        expect(await endsOf(a)).toEqual(before);
        const marks = await getServiceTestDb()
            .select()
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, a.f.payerId));
        expect(marks.map((mark) => mark.reason)).toEqual(['COBRO_POSTERIOR_A_LA_BAJA']);
    });
});
