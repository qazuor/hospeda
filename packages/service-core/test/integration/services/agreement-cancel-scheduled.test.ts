// HOS-3566 (A2.31): an ACTIVE agreement is cancelled at the end of its paid period (S11, S49).
import { emailOutboxModel, inArray, payments, subscriptions } from '@repo/db';
import { CancellationReasonEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    ENDED,
    endableAgreement,
    lineVerticals,
    mailAgreement,
    mailsOf,
    ownerActor,
    SCHEDULED,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { readAgreementEnd } from './support/agreement-end-fixtures.js';
import {
    agreementState,
    creditedCharge,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

type Seed = NonNullable<Parameters<typeof endableAgreement>[0]>;
const DAY_MS = 86_400_000;
const template = 'billing.scheduled-cancellation';

/** An active agreement whose first month (from 2026-12-26) is paid. */
async function paidAgreement(seed: Seed = {}) {
    const a = await endableAgreement(seed);
    await creditedCharge(a.f, a.ports);
    a.f.clock.advance({ ms: 5 * DAY_MS });
    a.facts.length = 0;
    a.coverage.length = 0;
    return a;
}

describe('S11 on an agreement payer', () => {
    it('schedules payer and children to the same end and cancels only after the commit', async () => {
        // Arrange
        const { f, ports, facts, coverage } = await paidAgreement();
        const seenAtCancel: unknown[] = [];
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (input) => {
            seenAtCancel.push(await statusesOf(f));
            return realCancel(input);
        });

        // Act
        const result = await cancelActiveSubscription(
            {
                actor: ownerActor(f.userId),
                subscriptionId: f.payerId,
                reason: CancellationReasonEnum.TOO_EXPENSIVE
            },
            ports
        );

        // Assert
        const serviceEndsAt = new Date('2027-01-26T12:00:00.000Z');
        expect(result).toEqual({
            outcome: 'SCHEDULED',
            subscriptionId: f.payerId,
            serviceEndsAt,
            basis: 'PAID_PERIOD',
            cancelCall: 'SENT',
            complements: { decided: 0, calls: [] }
        });
        const state = await agreementState(f);
        expect(await statusesOf(f)).toEqual(SCHEDULED);
        expect([state.payer, ...state.children].map((row) => row.serviceEndsAt)).toEqual([
            serviceEndsAt,
            serviceEndsAt,
            serviceEndsAt,
            serviceEndsAt
        ]);
        expect(state.payer.cancellationReason).toBe('TOO_EXPENSIVE');
        expect(state.losses).toEqual([]);
        expect(state.marks).toEqual([]);
        expect(seenAtCancel).toEqual([SCHEDULED]);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });

        const decisions = await decisionsOf({ payerId: f.payerId, reason: 'S11' });
        expect(decisions).toEqual([
            expect.objectContaining({ actorType: 'owner', actorId: f.userId })
        ]);
        expect(coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        for (const event of coverage) expect(event.change).toBe('CHANGED');
        expect(facts).toEqual([
            {
                kind: 'CANCEL_SCHEDULED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(lineVerticals),
                lineCount: 3,
                actorKind: 'USER',
                occurredAt: f.clock.now(),
                serviceEndsAt,
                basis: 'PAID_PERIOD',
                reason: 'TOO_EXPENSIVE'
            }
        ]);
        const mails = await mailsOf({ userId: f.userId, template });
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toEqual({
            subscriptionId: f.payerId,
            locale: 'es',
            accountUnclaimed: expect.any(Boolean),
            agreement: mailAgreement,
            serviceEndsAt: '2027-01-26T12:00:00.000Z'
        });
    });

    it('staff cancels under the same rules, and S12 later says staff ended it', async () => {
        const { f, ports, facts } = await paidAgreement();
        const actor = await staffActor();
        const result = await cancelActiveSubscription({ actor, subscriptionId: f.payerId }, ports);
        expect(result).toMatchObject({ outcome: 'SCHEDULED', basis: 'PAID_PERIOD' });
        expect(await statusesOf(f)).toEqual(SCHEDULED);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S11' })).toEqual([
            expect.objectContaining({ actorType: 'admin', actorId: actor.id })
        ]);
        expect(facts).toEqual([
            expect.objectContaining({ kind: 'CANCEL_SCHEDULED', actorKind: 'ADMIN' })
        ]);
        f.clock.set({ at: result.serviceEndsAt });
        const db = getServiceTestDb();
        await db.transaction((tx) =>
            serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: f.clock.now() })
        );
        expect(await statusesOf(f)).toEqual(ENDED);
        expect((await readAgreementEnd(db, f)).agreement.endReason).toBe('STAFF_CANCELLED');
    });

    it.each([
        // Around the Argentina midnight a card month keeps the charge's own instant, as for a
        // principal: the Argentina calendar of D29 is the MANUAL one.
        ['2027-03-01T02:00:00.000Z', '2027-04-01T02:00:00.000Z'],
        ['2027-03-01T03:00:00.000Z', '2027-04-01T03:00:00.000Z']
    ])('a month charged at %s ends at %s, as for a principal', async (chargedAt, endsAt) => {
        const { f, ports } = await endableAgreement({ start: new Date(chargedAt) });
        await creditedCharge(f, ports);
        const result = await cancelActiveSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );
        expect(result.serviceEndsAt.toISOString()).toBe(endsAt);
    });

    it('an agreement not charged yet ends now', async () => {
        const { f, ports } = await endableAgreement();
        const result = await cancelActiveSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );
        expect(result).toMatchObject({ basis: 'NOW', serviceEndsAt: f.clock.now() });
        expect(await statusesOf(f)).toEqual(SCHEDULED);
    });

    it('a repeated cancel changes nothing and queues no second mail', async () => {
        const { f, ports, facts, coverage } = await paidAgreement();
        const input = { actor: ownerActor(f.userId), subscriptionId: f.payerId };
        await cancelActiveSubscription(input, ports);
        const before = await agreementState(f);
        const events = [facts.length, coverage.length];
        const cancel = vi.spyOn(f.provider, 'cancel');
        expect((await cancelActiveSubscription(input, ports)).outcome).toBe('ALREADY_SCHEDULED');
        expect(await agreementState(f)).toEqual(before);
        expect([facts.length, coverage.length]).toEqual(events);
        expect(cancel).not.toHaveBeenCalled();
        expect(await mailsOf({ userId: f.userId, template })).toHaveLength(1);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S11' })).toHaveLength(1);
    });

    it('waits for the mail before cancelling at the provider, and the mail is the act’s own', async () => {
        const { f, ports } = await paidAgreement({ delivered: false });
        const cancel = vi.spyOn(f.provider, 'cancel');
        const result = await cancelActiveSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );
        expect(result).toMatchObject({ outcome: 'SCHEDULED', cancelCall: 'NOTICE_PENDING' });
        expect(cancel).not.toHaveBeenCalled();
        const mails = await mailsOf({ userId: f.userId, template });
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ agreement: mailAgreement });
    });

    it.each([
        'OWNER',
        'STAFF'
    ] as const)('a drifted child does not stop %s: it is marked and left alone', async (who) => {
        const { f, ports } = await paidAgreement();
        const [drifted = ''] = f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: drifted, status: 'SUSPENDED' });
        const actor = who === 'OWNER' ? ownerActor(f.userId) : await staffActor();
        const result = await cancelActiveSubscription({ actor, subscriptionId: f.payerId }, ports);
        expect(result.outcome).toBe('SCHEDULED');
        const state = await agreementState(f);
        expect(state.payer.status).toBe('CANCEL_SCHEDULED');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'SUSPENDED' : 'CANCEL_SCHEDULED');
        expect(state.marks).toEqual([
            expect.objectContaining({
                subscriptionId: drifted,
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: null
            })
        ]);
    });

    it('a MANUAL payer is decided and mailed, with nothing to cancel at the provider', async () => {
        const db = getServiceTestDb();
        const linked = await paidAgreement();
        const manual = await db.transaction((tx) =>
            seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
            })
        );
        const cancel = vi.spyOn(linked.f.provider, 'cancel');
        const result = await cancelActiveSubscription(
            { actor: ownerActor(manual.userId), subscriptionId: manual.payerId },
            linked.ports
        );
        expect(result).toMatchObject({ outcome: 'SCHEDULED', cancelCall: 'NOT_APPLICABLE' });
        expect(cancel).not.toHaveBeenCalled();
        expect(await mailsOf({ userId: manual.userId, template })).toHaveLength(1);
        expect(await decisionsOf({ payerId: manual.payerId, reason: 'S11' })).toEqual([
            expect.objectContaining({ actorType: 'owner' })
        ]);
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED', serviceEndsAt: null })
            .where(inArray(subscriptions.id, [manual.payerId, ...manual.childIds]));
    });

    it('a stranger is told it does not exist, and nothing is written', async () => {
        const { f, ports } = await paidAgreement();
        const before = await agreementState(f);
        await expect(
            cancelActiveSubscription(
                {
                    actor: { id: crypto.randomUUID(), roles: [], permissions: [] },
                    subscriptionId: f.payerId
                },
                ports
            )
        ).rejects.toMatchObject({ reason: 'SUBSCRIPTION_NOT_FOUND' });
        expect(await agreementState(f)).toEqual(before);
    });

    it('rolls payer, children, decision and mail back together', async () => {
        const { f, ports } = await paidAgreement();
        const enqueue = emailOutboxModel.enqueue.bind(emailOutboxModel);
        const spy = vi.spyOn(emailOutboxModel, 'enqueue').mockImplementation(async (...args) => {
            await enqueue(...args);
            throw new Error('outbox down');
        });
        const before = await agreementState(f);
        await expect(
            cancelActiveSubscription(
                { actor: ownerActor(f.userId), subscriptionId: f.payerId },
                ports
            )
        ).rejects.toThrow('outbox down');
        spy.mockRestore();
        expect(await agreementState(f)).toEqual(before);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S11' })).toEqual([]);
    });

    it('waits for a renewal being credited and ends with the month it paid', async () => {
        // Arrange: a renewal received and not credited yet.
        const { f, ports } = await paidAgreement();
        const db = getServiceTestDb();
        f.clock.set({ at: new Date('2027-01-26T15:00:00.000Z') });
        const [renewal] = await db
            .insert(payments)
            .values({
                subscriptionId: f.payerId,
                amount: f.amount.amountMinor,
                currency: 'ARS',
                status: 'PENDING',
                provider: 'MERCADO_PAGO',
                providerFactId: crypto.randomUUID(),
                factAt: f.clock.now()
            })
            .returning();
        if (!renewal) throw new Error('renewal missing');

        // Act: the credit already holds the payer when the customer cancels.
        const pending: { cancel?: ReturnType<typeof cancelActiveSubscription> } = {};
        await creditPayment(
            { paymentId: renewal.id, chargeCreatedAt: f.clock.now() },
            {
                ...ports,
                beforeOptimisticUpdate: async () => {
                    pending.cancel = cancelActiveSubscription(
                        { actor: ownerActor(f.userId), subscriptionId: f.payerId },
                        ports
                    );
                    await waitForLockWaiters(1);
                }
            }
        );
        await pending.cancel;

        // Assert
        const state = await agreementState(f);
        expect(await statusesOf(f)).toEqual(SCHEDULED);
        const ends = [state.payer, ...state.children].map((row) => row.serviceEndsAt);
        expect(ends).toEqual(Array.from({ length: 4 }, () => new Date('2027-02-26T15:00:00.000Z')));
    });
});
