// HOS-3573 (A2.34): cancelling an agreement in grace or suspended ends it at once (S23/S24, S49).
import { FakePaymentProvider } from '@repo/payments/fake';
import { CancellationReasonEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { resolveChargesStopped } from '../../../src/services/billing/subscription/charges-stopped.js';
import { providerLinkCancellationSeen } from '../../../src/services/billing/subscription/provider-link-cancellation-seen.js';
import { readOwnEndedSubscriptions } from '../../../src/services/billing/subscription/read-own-ended-subscriptions.js';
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
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import {
    retireCancelDirectRows,
    seedDirectCancellation
} from './support/cancel-direct-fixtures.js';

afterEach(retireAgreements);
afterEach(retireCancelDirectRows);
afterAll(closeServiceTestPool);

const template = 'billing.direct-cancellation';
const cases = [
    { state: 'GRACE', transition: 'S24', path: 'DIRECT_FROM_GRACE', who: 'OWNER' },
    { state: 'SUSPENDED', transition: 'S23', path: 'DIRECT_FROM_SUSPENDED', who: 'OWNER' },
    { state: 'GRACE', transition: 'S24', path: 'DIRECT_FROM_GRACE', who: 'STAFF' },
    { state: 'SUSPENDED', transition: 'S23', path: 'DIRECT_FROM_SUSPENDED', who: 'STAFF' }
] as const;

describe('S23/S24 on an agreement payer', () => {
    it.each(cases)('$who from $state ends payer, children and agreement at once', async (c) => {
        // Arrange
        const { f, ports, facts, coverage } = await endableAgreement({ state: c.state });
        const staff = await staffActor();
        const actor = c.who === 'OWNER' ? ownerActor(f.userId) : staff;
        const seenAtCancel: unknown[] = [];
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (input) => {
            seenAtCancel.push(await statusesOf(f));
            return realCancel(input);
        });

        // Act
        const result = await cancelDirectSubscription(
            {
                actor,
                subscriptionId: f.payerId,
                reason: CancellationReasonEnum.TOO_EXPENSIVE
            },
            { ...ports, cancellationSeen: providerLinkCancellationSeen }
        );

        // Assert
        const now = f.clock.now();
        expect(result).toEqual({
            outcome: 'CANCELLED',
            subscriptionId: f.payerId,
            origin: c.state === 'GRACE' ? 'GRACE_PERIOD' : 'SUSPENDED',
            transition: c.transition,
            serviceEndedAt: now,
            cancelCall: 'SENT',
            successionClosed: false,
            orphanedAddonIds: [],
            addonCancelCalls: [],
            chargesStopped: true
        });
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement).toMatchObject({
            endReason: c.who === 'OWNER' ? 'CUSTOMER_CANCELLED' : 'STAFF_CANCELLED',
            endedAt: now
        });
        expect(end.payer.serviceEndsAt).toEqual(now);
        expect(end.losses.map((loss) => loss.vertical).sort()).toEqual(lineVerticals);
        expect(end.marks).toEqual([]);
        expect(seenAtCancel).toEqual([ENDED]);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });
        expect(await decisionsOf({ payerId: f.payerId, reason: c.transition })).toEqual([
            expect.objectContaining({
                actorType: c.who === 'OWNER' ? 'owner' : 'admin',
                actorId: actor.id
            })
        ]);
        expect(coverage.map((event) => [event.vertical, event.change]).sort()).toEqual(
            lineVerticals.map((vertical) => [vertical, 'CHANGED'])
        );
        const by = c.who === 'OWNER' ? 'USER' : 'ADMIN';
        expect(facts).toEqual([
            {
                kind: 'SUBSCRIPTION_CANCELLED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(lineVerticals),
                lineCount: 3,
                actorKind: by,
                cancelledBy: by,
                path: c.path,
                wasScheduled: false,
                occurredAt: now,
                reason: 'TOO_EXPENSIVE'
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

    it('a repeated cancel changes nothing', async () => {
        const { f, ports, facts, coverage } = await endableAgreement({ state: 'GRACE' });
        const input = { actor: ownerActor(f.userId), subscriptionId: f.payerId };
        await cancelDirectSubscription(input, ports);
        const before = await agreementState(f);
        const events = [facts.length, coverage.length];
        const cancel = vi.spyOn(f.provider, 'cancel');
        expect((await cancelDirectSubscription(input, ports)).outcome).toBe('ALREADY_CANCELLED');
        expect(await agreementState(f)).toEqual(before);
        expect([facts.length, coverage.length]).toEqual(events);
        expect(cancel).not.toHaveBeenCalled();
    });

    it.each([
        'OWNER',
        'STAFF'
    ] as const)('a drifted live child follows for %s, and a terminal one is left as it was', async (who) => {
        const { f, ports } = await endableAgreement({ state: 'SUSPENDED' });
        const [live = '', terminal = ''] = f.childIds;
        const db = getServiceTestDb();
        await driftChild({ tx: db, childId: live, status: 'ACTIVE' });
        await driftChild({ tx: db, childId: terminal, status: 'ABANDONED' });
        const actor = who === 'OWNER' ? ownerActor(f.userId) : await staffActor();
        const result = await cancelDirectSubscription({ actor, subscriptionId: f.payerId }, ports);
        expect(result.outcome).toBe('CANCELLED');
        const state = await agreementState(f);
        for (const child of state.children)
            expect(child.status).toBe(child.id === terminal ? 'ABANDONED' : 'CANCELLED');
        expect(state.agreement).toBe('ENDED');
        expect(state.marks).toEqual([
            expect.objectContaining({
                subscriptionId: terminal,
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: null
            })
        ]);
    });

    it('a MANUAL payer ends with nothing to cancel at the provider, and is mailed', async () => {
        const db = getServiceTestDb();
        const { f, ports } = await endableAgreement();
        const manual = await db.transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'SUSPENDED' })
        );
        const cancel = vi.spyOn(f.provider, 'cancel');
        const result = await cancelDirectSubscription(
            { actor: ownerActor(manual.userId), subscriptionId: manual.payerId },
            ports
        );
        expect(result).toMatchObject({
            outcome: 'CANCELLED',
            cancelCall: 'NOT_APPLICABLE',
            chargesStopped: true
        });
        expect(cancel).not.toHaveBeenCalled();
        expect((await readAgreementEnd(db, manual)).agreement.endReason).toBe('CUSTOMER_CANCELLED');
        expect(await mailsOf({ userId: manual.userId, template })).toHaveLength(1);
        expect(await decisionsOf({ payerId: manual.payerId, reason: 'S23' })).toEqual([]);
    });

    it('a provider failure after the commit undoes nothing', async () => {
        const { f, ports } = await endableAgreement({ state: 'GRACE' });
        vi.spyOn(f.provider, 'cancel').mockRejectedValue(new Error('provider down'));
        const result = await cancelDirectSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );
        expect(result).toMatchObject({ outcome: 'CANCELLED', cancelCall: 'FAILED' });
        expect(await statusesOf(f)).toEqual(ENDED);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S24' })).toHaveLength(1);
    });

    it('an unconfirmed cancellation leaves every line vertical chargeable until it is seen', async () => {
        // Arrange
        const { f, ports } = await endableAgreement({ state: 'GRACE' });
        vi.spyOn(f.provider, 'cancel').mockRejectedValue(new Error('provider down'));
        const stopped = () =>
            Promise.all(
                lineVerticals.map((vertical) =>
                    resolveChargesStopped({ userId: f.userId, vertical })
                )
            );

        // Act
        const result = await cancelDirectSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            { ...ports, cancellationSeen: providerLinkCancellationSeen }
        );

        // Assert
        expect(result).toMatchObject({ outcome: 'CANCELLED', chargesStopped: false });
        expect(await stopped()).toEqual([false, false, false]);
        expect(await resolveChargesStopped({ userId: f.userId, vertical: 'experience' })).toBe(
            true
        );
        await providerLinkCancellationSeen.annotateCancellationSeen({
            subscriptionId: f.payerId,
            seenAt: f.clock.now()
        });
        expect(await stopped()).toEqual([true, true, true]);
    });

    it('a live agreement leaves no vertical with an unconfirmed charge', async () => {
        const { f } = await endableAgreement({ state: 'ACTIVE' });
        for (const vertical of lineVerticals)
            expect(await resolveChargesStopped({ userId: f.userId, vertical })).toBe(true);
    });

    it('answers for every vertical of the agreement, whatever the order of its lines', async () => {
        // Arrange: a common subscription of accommodation ended without a confirmed cancellation.
        const { f: base, ports } = await endableAgreement({ lines: [{ vertical: 'partner' }] });
        const fake = new FakePaymentProvider({
            idNamespace: crypto.randomUUID(),
            clock: base.clock
        });
        const common = await seedDirectCancellation({
            fake,
            status: 'SUSPENDED',
            preapproval: 'LIVE'
        });
        vi.spyOn(fake, 'cancel').mockRejectedValue(new Error('provider down'));
        const { userId } = common;
        await cancelDirectSubscription(
            { actor: ownerActor(userId), subscriptionId: common.subscriptionId },
            { ...ports, provider: fake, cancellationSeen: providerLinkCancellationSeen }
        );
        const endAgreement = async (
            lines: NonNullable<Parameters<typeof endableAgreement>[0]>['lines']
        ) => {
            const other = await endableAgreement({ userId, lines, state: 'GRACE' });
            return cancelDirectSubscription(
                { actor: ownerActor(userId), subscriptionId: other.f.payerId },
                { ...other.ports, cancellationSeen: providerLinkCancellationSeen }
            );
        };

        // Act and assert
        const venue = { vertical: 'venue' } as const;
        const accommodation = { vertical: 'accommodation' } as const;
        expect(await endAgreement([venue, accommodation])).toMatchObject({ chargesStopped: false });
        expect(await endAgreement([accommodation, venue])).toMatchObject({ chargesStopped: false });
        expect(await endAgreement([venue, { vertical: 'partner' }])).toMatchObject({
            chargesStopped: true
        });
    });

    it('a child is never told as an ended subscription to sign up for again', async () => {
        // Arrange: only a scheduled end copies the end of the service to the children.
        const { f, ports } = await endableAgreement({ state: 'ACTIVE' });
        await creditedCharge(f, ports);
        const scheduled = await cancelActiveSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );
        if (scheduled.outcome !== 'SCHEDULED') throw new Error('Expected a scheduled end');

        // Act
        await getServiceTestDb().transaction((tx) =>
            serviceEndS12ForPayer({
                tx,
                subscriptionId: f.payerId,
                now: scheduled.serviceEndsAt
            })
        );

        // Assert
        expect(await statusesOf(f)).toEqual(ENDED);
        const { children } = await agreementState(f);
        expect(children.map((child) => child.serviceEndsAt)).toEqual(
            children.map(() => scheduled.serviceEndsAt)
        );
        expect(await readOwnEndedSubscriptions({ userId: f.userId })).toEqual([]);
    });

    it('waits for another end of the same agreement and then writes nothing', async () => {
        // Arrange: the provider's cancellation holds agreement and payer on another connection.
        const { f, ports, facts, coverage } = await endableAgreement({ state: 'GRACE' });
        const db = getServiceTestDb();
        const pending: { cancel?: ReturnType<typeof cancelDirectSubscription> } = {};
        const staff = await staffActor();
        await cancelPayerAs({
            db,
            payerId: f.payerId,
            cause: 'PROVIDER_CANCELLED',
            now: f.clock.now(),
            whileLocked: async () => {
                // Act
                pending.cancel = cancelDirectSubscription(
                    { actor: staff, subscriptionId: f.payerId },
                    ports
                );
                await waitForBlockedWriter();
            }
        });

        // Assert
        expect((await pending.cancel)?.outcome).toBe('ALREADY_CANCELLED');
        const end = await readAgreementEnd(db, f);
        expect(end.agreement.endReason).toBe('PROVIDER_CANCELLED');
        expect(end.losses).toHaveLength(3);
        expect(facts).toEqual([]);
        expect(coverage).toEqual([]);
        expect(await mailsOf({ userId: f.userId, template })).toEqual([]);
    });
});
