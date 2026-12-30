// HOS-3407 (A4b.14): a late payment of a suspended MANUAL agreement brings back every line and
// re-dates the period to the instant it is registered (MP4, S47, AC-12.27, AC-12.48, AC-12.51).
import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import {
    accommodations,
    coveredPeriods,
    domainEvent,
    eq,
    manualPaymentModel,
    receipts,
    subscriptions,
    users,
    venues
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { CancellationReasonEnum, PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { expireManualGraces } from '../../../src/services/billing/subscription/expire-manual-grace.service.js';
import {
    previewLateManualPaymentRegistration,
    registerLateManualPayment
} from '../../../src/services/billing/subscription/register-late-manual-payment.service.js';
import { registerUnallocatedManualPayment } from '../../../src/services/billing/subscription/register-unallocated-manual-payment.service.js';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation, seedVenue } from './helpers.js';
import { noAddonPorts, ownerActor } from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    agreementState,
    holdTransaction,
    recordingPorts,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    activeManualAgreement,
    installmentsOfPayer,
    MANUAL_VERTICALS,
    openInstallmentOf,
    retireManualAgreements,
    staffActor
} from './support/agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

/** The April installment: opened on the 1st, suspended at 00:00 of the 11th. */
const DUE = new Date('2027-04-01T03:00:00.000Z');
const OPENED = new Date('2027-04-01T03:13:00.000Z');
const EXPIRY_RUN = new Date('2027-04-11T03:43:00.000Z');
const APRIL_12 = new Date('2027-04-12T15:00:00.000Z');

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** Listings of the customer that billing took down, one per count. */
async function hiddenListings(userId: string, vertical: 'accommodation' | 'venue', count: number) {
    const db = getServiceTestDb();
    const publicationStatus = PublicationStatusEnum.UNPUBLISHED_BY_BILLING;
    const ids: string[] = [];
    for (let index = 0; index < count; index++) {
        if (vertical === 'venue') {
            const { venueId } = await seedVenue(db, { publicationStatus });
            await db.update(venues).set({ ownerId: userId }).where(eq(venues.id, venueId));
            ids.push(venueId);
        } else {
            const { accommodationId } = await seedAccommodation(db, { publicationStatus });
            await db
                .update(accommodations)
                .set({ ownerId: userId })
                .where(eq(accommodations.id, accommodationId));
            ids.push(accommodationId);
        }
    }
    return ids;
}

/** An agreement in grace with its April installment open. */
async function inGrace(input: Parameters<typeof activeManualAgreement>[0] = {}) {
    const f = await activeManualAgreement(input);
    const db = getServiceTestDb();
    await db
        .update(subscriptions)
        .set({ nextChargeAt: DUE })
        .where(eq(subscriptions.id, f.payerId));
    const { manualPaymentId } = await openInstallmentOf(f, OPENED);
    const actor = staffActor();
    await db
        .insert(users)
        .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
    const coverage: CoverageChangedEvent[] = [];
    const applier = vi.fn();
    const inherits = vi.fn(async () => false);
    const register = (at: Date, input: { readonly actor?: typeof actor } = {}) =>
        registerLateManualPayment(
            { actor: input.actor ?? actor, subscriptionId: f.payerId, manualPaymentId },
            {
                clock: { now: () => at },
                coverageNotices: {
                    emitCoverageChanged: async (event: CoverageChangedEvent) =>
                        void coverage.push(event)
                },
                scheduledChangeApplier: { applyScheduledChange: applier },
                complementPorts: {
                    provider: new FakePaymentProvider({
                        clock: { now: () => at },
                        idNamespace: crypto.randomUUID()
                    }),
                    beforeCancelNotice: outboxBeforeCancelNotice(),
                    touristVipInheritance: { inherits },
                    complements: noAddonPorts.complements
                }
            }
        );
    return { f, manualPaymentId, actor, coverage, applier, inherits, register };
}

type Scenario = Awaited<ReturnType<typeof inGrace>>;

/** The expiry job over this agreement's payer only. */
function expiryOf(s: Scenario) {
    const find = manualPaymentModel.findManualGracesDue.bind(manualPaymentModel);
    vi.spyOn(manualPaymentModel, 'findManualGracesDue').mockImplementation(async (query) =>
        (await find({ ...query, limit: 10_000 })).filter((row) => row.userId === s.f.userId)
    );
    return () =>
        expireManualGraces(
            { pageSize: 1000 },
            {
                clock: { now: () => EXPIRY_RUN },
                beforeCancelNotice: outboxBeforeCancelNotice()
            }
        );
}

/** An agreement the expiry job suspended on April 11. */
async function suspended(input: Parameters<typeof activeManualAgreement>[0] = {}) {
    const s = await inGrace(input);
    await expect(expiryOf(s)()).resolves.toMatchObject({ suspended: 1, errors: 0 });
    return s;
}

const statuses = async (s: Scenario) => {
    const state = await agreementState(s.f);
    return [state.payer.status, ...state.children.map((child) => child.status)];
};

/** Payer, installments, coverage and receipts: everything a late payment writes. */
async function written(s: Scenario) {
    const db = getServiceTestDb();
    const state = await agreementState(s.f);
    return {
        rows: [state.payer, ...state.children],
        installments: await installmentsOfPayer(s.f.payerId),
        covered: await db
            .select()
            .from(coveredPeriods)
            .where(eq(coveredPeriods.manualPaymentId, s.manualPaymentId)),
        receipts: await db
            .select()
            .from(receipts)
            .where(eq(receipts.manualPaymentId, s.manualPaymentId))
    };
}

describe('a late payment of a suspended MANUAL agreement', () => {
    it.each([
        ['April 12', '2027-04-12T15:00:00.000Z', '2027-05-01T03:00:00.000Z'],
        ['April 20', '2027-04-20T15:00:00.000Z', '2027-06-01T03:00:00.000Z'],
        ['May 5', '2027-05-05T15:00:00.000Z', '2027-06-01T03:00:00.000Z'],
        ['September 20, months later', '2027-09-20T15:00:00.000Z', '2027-11-01T03:00:00.000Z']
    ])('registered on %s re-dates the period to that instant', async (_name, at, next) => {
        const s = await suspended();
        const now = new Date(at);
        const nextChargeAt = new Date(next);

        const result = await s.register(now);

        expect(result).toMatchObject({
            effect: 'S7',
            periodStart: now,
            reimputedFrom: DUE,
            nextChargeAt
        });
        expect(await statuses(s)).toEqual(Array(4).fill('ACTIVE'));
        const after = await written(s);
        expect(after.rows[0]?.nextChargeAt).toEqual(nextChargeAt);
        expect(after.installments).toEqual([
            expect.objectContaining({ status: 'REGISTERED', periodStart: now })
        ]);
        expect(after.covered.map((row) => row.periodStart)).toEqual([now]);
        expect(after.receipts).toHaveLength(1);
        const redated = await getServiceTestDb()
            .select()
            .from(domainEvent)
            .where(eq(domainEvent.entityId, s.manualPaymentId));
        expect(redated.map((event) => event.eventType)).toContain('manual_payment.reimputed');
    });

    it('previews what returns on each line, the period and the next installment', async () => {
        const s = await suspended();
        const before = await written(s);

        const preview = await previewLateManualPaymentRegistration(
            { actor: s.actor, subscriptionId: s.f.payerId, manualPaymentId: s.manualPaymentId },
            { clock: { now: () => APRIL_12 } }
        );

        expect(preview).toMatchObject({
            effect: 'S7',
            periodStart: DUE,
            reimputedPeriodStart: APRIL_12,
            nextChargeAt: new Date('2027-05-01T03:00:00.000Z')
        });
        if (!('lines' in preview)) throw new Error('No lines');
        expect(preview.lines.map((line) => line.vertical).sort()).toEqual([...MANUAL_VERTICALS]);
        for (const line of preview.lines) {
            expect(line.planName).not.toBe('');
            expect(line.returns.kind).toBe(line.vertical === 'partner' ? 'PARTNER' : 'LISTINGS');
        }
        expect(await written(s)).toEqual(before);
    });

    it('previews each line with its own plan name and what that plan publishes', async () => {
        const s = await suspended({
            lines: [
                { vertical: 'accommodation', planName: 'Lodging line', publicationLimit: 1 },
                { vertical: 'venue', planName: 'Venue line', publicationLimit: 5 }
            ]
        });
        const lodgings = await hiddenListings(s.f.userId, 'accommodation', 3);
        const venuesOwned = await hiddenListings(s.f.userId, 'venue', 2);

        const preview = await previewLateManualPaymentRegistration(
            { actor: s.actor, subscriptionId: s.f.payerId, manualPaymentId: s.manualPaymentId },
            { clock: { now: () => APRIL_12 } }
        );

        if (!('lines' in preview)) throw new Error('No lines');
        const byVertical = Object.fromEntries(
            preview.lines.map((line) => {
                if (line.returns.kind !== 'LISTINGS') throw new Error('No listings');
                const { limit, listings } = line.returns;
                return [
                    line.vertical,
                    {
                        planName: line.planName,
                        limit,
                        ids: listings.map((row) => row.id).sort(),
                        outcomes: listings.map((row) => row.outcome).sort()
                    }
                ];
            })
        );
        expect(byVertical).toEqual({
            accommodation: {
                planName: 'Lodging line',
                limit: 1,
                ids: [...lodgings].sort(),
                outcomes: ['NO_SLOT', 'NO_SLOT', 'RETURNS']
            },
            venue: {
                planName: 'Venue line',
                limit: 5,
                ids: [...venuesOwned].sort(),
                outcomes: ['RETURNS', 'RETURNS']
            }
        });
    });

    it('sends one coverage event per child vertical and runs no plan or add-on work', async () => {
        const s = await suspended();

        await s.register(APRIL_12);

        expect(s.coverage.map((event) => event.vertical).sort()).toEqual([...MANUAL_VERTICALS]);
        expect(new Set(s.coverage.map((event) => event.userId))).toEqual(new Set([s.f.userId]));
        expect(s.applier).not.toHaveBeenCalled();
        expect(s.inherits).not.toHaveBeenCalled();
    });

    it('takes a second transfer as unallocated: there is nothing left unpaid', async () => {
        const s = await suspended();
        await s.register(APRIL_12);
        const before = await written(s);

        await expect(s.register(APRIL_12)).rejects.toMatchObject({
            reason: 'MANUAL_PAYMENT_NOT_DECLARED_UNPAID'
        });
        const second = await registerUnallocatedManualPayment(
            { actor: s.actor, subscriptionId: s.f.payerId },
            { clock: { now: () => APRIL_12 } }
        );

        expect(second.mark).toBe('COBRO_DUPLICADO');
        const after = await written(s);
        expect(after.rows).toEqual(before.rows);
        expect(after.receipts).toEqual(before.receipts);
    });

    it('refuses a period already covered with the same start, writing nothing', async () => {
        const s = await suspended();
        const db = getServiceTestDb();
        const other = await manualPaymentModel.insertRegisteredUnallocated({
            subscriptionId: s.f.payerId,
            periodStart: APRIL_12,
            registeredBy: s.actor.id,
            registeredAt: APRIL_12,
            tx: db
        });
        await db.insert(coveredPeriods).values({
            subscriptionId: s.f.payerId,
            periodStart: APRIL_12,
            manualPaymentId: other.id,
            creditedAt: APRIL_12
        });
        const before = await written(s);
        const conflict = { code: 'ALREADY_EXISTS', reason: 'MANUAL_PAYMENT_COVERAGE_CONFLICT' };

        await expect(
            previewLateManualPaymentRegistration(
                { actor: s.actor, subscriptionId: s.f.payerId, manualPaymentId: s.manualPaymentId },
                { clock: { now: () => APRIL_12 } }
            )
        ).rejects.toMatchObject(conflict);
        await expect(s.register(APRIL_12)).rejects.toMatchObject(conflict);

        expect(await written(s)).toEqual(before);
        expect(s.coverage).toEqual([]);
    });

    it('refuses staff without BILLING_MANAGE_AGREEMENTS and sends a child to its payer', async () => {
        const s = await suspended();
        const before = await written(s);
        const unallowed = {
            ...s.actor,
            permissions: s.actor.permissions.filter(
                (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
            )
        };

        await expect(s.register(APRIL_12, { actor: unallowed })).rejects.toMatchObject({
            code: 'FORBIDDEN',
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
        });
        await expect(
            registerLateManualPayment(
                {
                    actor: s.actor,
                    subscriptionId: s.f.childIds[0] ?? '',
                    manualPaymentId: s.manualPaymentId
                },
                { clock: { now: () => APRIL_12 } }
            )
        ).rejects.toMatchObject({
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: s.f.payerId }
        });

        expect(await written(s)).toEqual(before);
    });
});

/** Queues both acts behind the agreement's lock, in this order, then lets them run. */
async function race<A, B>(s: Scenario, first: () => Promise<A>, second: () => Promise<B>) {
    const holder = holdTransaction((tx) =>
        lockAgreementScope({ tx, agreementId: s.f.agreementId })
    );
    await holder.ready;
    let one: Promise<[PromiseSettledResult<A>]>;
    let two: Promise<[PromiseSettledResult<B>]>;
    try {
        one = Promise.allSettled([first()]);
        await waitForLockWaiters(1);
        two = Promise.allSettled([second()]);
        await waitForLockWaiters(2);
    } finally {
        // A missing waiter must fail this test, not leave the lock held for the next ones.
        await holder.release();
    }
    return [(await one)[0], (await two)[0]] as const;
}

/** The customer cancelling their suspended or in-grace agreement. */
function cancelOf(s: Scenario) {
    const clock = agreementClock(APRIL_12);
    const { ports } = recordingPorts({
        provider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() }),
        clock,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    return () =>
        cancelDirectSubscription(
            {
                actor: ownerActor(s.f.userId),
                subscriptionId: s.f.payerId,
                reason: CancellationReasonEnum.TOO_EXPENSIVE
            },
            { ...ports, ...noAddonPorts }
        );
}

describe('a late payment against concurrent acts (real transactions)', () => {
    it('arriving before the expiry job is refused and the job suspends', async () => {
        const s = await inGrace();
        const expire = expiryOf(s);

        const [registered, job] = await race(s, () => s.register(EXPIRY_RUN), expire);

        expect(registered).toMatchObject({
            status: 'rejected',
            reason: { reason: 'MANUAL_PAYMENT_NOT_DECLARED_UNPAID' }
        });
        expect(job).toMatchObject({ status: 'fulfilled', value: { suspended: 1, errors: 0 } });
        expect(await statuses(s)).toEqual(Array(4).fill('SUSPENDED'));
    });

    it('arriving after the expiry job reactivates what it suspended', async () => {
        const s = await inGrace();
        const expire = expiryOf(s);

        const [job, registered] = await race(s, expire, () => s.register(APRIL_12));

        expect(job).toMatchObject({ status: 'fulfilled', value: { suspended: 1, errors: 0 } });
        expect(registered).toMatchObject({ status: 'fulfilled', value: { effect: 'S7' } });
        expect(await statuses(s)).toEqual(Array(4).fill('ACTIVE'));
    });

    it('two late registrations record one payment', async () => {
        const s = await suspended();

        const [first, second] = await race(
            s,
            () => s.register(APRIL_12),
            () => s.register(APRIL_12)
        );

        expect(first).toMatchObject({ status: 'fulfilled', value: { effect: 'S7' } });
        expect(second).toMatchObject({
            status: 'rejected',
            reason: { reason: 'MANUAL_PAYMENT_NOT_DECLARED_UNPAID' }
        });
        const after = await written(s);
        expect([after.covered.length, after.receipts.length]).toEqual([1, 1]);
    });

    it('a cancellation that arrives first leaves the payment refused', async () => {
        const s = await suspended();

        const [cancelled, registered] = await race(s, cancelOf(s), () => s.register(APRIL_12));

        expect(cancelled).toMatchObject({ status: 'fulfilled' });
        expect(registered).toMatchObject({
            status: 'rejected',
            reason: { reason: 'MANUAL_PAYMENT_NOT_SUSPENDED' }
        });
        expect(await statuses(s)).toEqual(Array(4).fill('CANCELLED'));
    });

    it('a payment that arrives first leaves the cancellation refused', async () => {
        const s = await suspended();

        const [registered, cancelled] = await race(s, () => s.register(APRIL_12), cancelOf(s));

        expect(registered).toMatchObject({ status: 'fulfilled', value: { effect: 'S7' } });
        expect(cancelled).toMatchObject({
            status: 'rejected',
            reason: { reason: 'CANCELLATION_STATE_NOT_ALLOWED' }
        });
        expect(await statuses(s)).toEqual(Array(4).fill('ACTIVE'));
    });
});
