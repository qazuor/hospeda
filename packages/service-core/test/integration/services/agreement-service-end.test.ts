import { agreementModel, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.ts';
import type { SinkFact } from '../../../src/services/billing/facts/billing-fact-sink.ts';
import { recordProviderCancellationDecided } from '../../../src/services/billing/reconciliation/provider-cancellation-decision.ts';
import { endScheduledServices } from '../../../src/services/billing/subscription/end-scheduled-services.service.ts';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.ts';
import { driftChild, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.ts';
import { seedOrphanOwner } from './support/addon-orphan-fixtures.ts';
import {
    cancelPayerAs,
    readAgreementEnd,
    seedScheduledAgreement,
    threeLines,
    waitForBlockedWriter
} from './support/agreement-end-fixtures.ts';
import {
    serviceEndNow as now,
    seedServiceEndComplement,
    seedServiceEndPrincipal,
    serviceEndFuture,
    serviceEndHarness,
    serviceEndPast,
    serviceEndPorts
} from './support/service-end-fixtures.ts';

afterAll(closeServiceTestPool);

type Tx = Parameters<typeof serviceEndPorts>[0];
const createdAt = new Date('2001-04-22T12:00:00.000Z');
const verticals = ['accommodation', 'experience', 'venue'];

const seedDue = (tx: Tx, serviceEndsAt = serviceEndPast) =>
    seedScheduledAgreement({ tx, serviceEndsAt, createdAt });

/** One clock over its own doubles; `facts` and `events` may be shared by two of them. */
function clockRun(db: Tx, facts: SinkFact[] = [], h = serviceEndHarness()) {
    const { ports } = serviceEndPorts(db, h);
    return {
        h,
        facts,
        run: () =>
            endScheduledServices(
                { limit: 100, db },
                { ...ports, billingFacts: { emit: (fact) => void facts.push(fact) } }
            )
    };
}

describe('S12 of an agreement payer (HOS-3569, AC-6.3, AC-6.6, AC-11.1)', () => {
    it('ends payer, three children and agreement once, and a second run writes nothing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedDue(tx);
            await tx
                .update(subscriptions)
                .set({ cancellationReason: 'TOO_EXPENSIVE' })
                .where(eq(subscriptions.id, f.payerId));
            const clock = clockRun(tx);
            const first = await clock.run();
            // Only the payer is ever selected: its three children are due and never listed.
            expect(first).toEqual({
                principals: { cancelled: 1, failed: 0 },
                complements: { cancelled: 0, failed: 0 },
                rows: [
                    {
                        subscriptionId: f.payerId,
                        phase: 'ACUERDO',
                        outcome: 'CANCELLED',
                        orphaned: [],
                        withdrawn: null
                    }
                ]
            });
            const end = await readAgreementEnd(tx, f);
            expect(end.payer).toMatchObject({
                status: 'CANCELLED',
                serviceEndsAt: serviceEndPast,
                graceStartedAt: null,
                graceEndsAt: null
            });
            expect(end.children.map((child) => child.status)).toEqual([
                'CANCELLED',
                'CANCELLED',
                'CANCELLED'
            ]);
            expect(end.agreement).toMatchObject({ status: 'ENDED', endedAt: now });
            expect(end.version.status).toBe('ENDED');
            // Coverage ended on the scheduled date, as for a principal, not when the clock ran.
            expect(end.losses.map((loss) => loss.vertical).sort()).toEqual(verticals);
            expect(end.losses.map((loss) => loss.lostAt)).toEqual([
                serviceEndPast,
                serviceEndPast,
                serviceEndPast
            ]);
            expect(end.marks).toEqual([]);

            expect(clock.facts).toHaveLength(1);
            const [fact] = clock.facts;
            expect(fact).toEqual({
                kind: 'SUBSCRIPTION_CANCELLED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.toSatisfy(
                    (value: string[]) => [...value].sort().join() === verticals.join()
                ),
                lineCount: 3,
                actorKind: 'SYSTEM',
                cancelledBy: 'SYSTEM',
                path: 'SERVICE_END',
                wasScheduled: true,
                occurredAt: now,
                reason: 'TOO_EXPENSIVE',
                lifetimeDays: 40
            });
            expect(fact && 'vertical' in fact).toBe(false);
            expect(clock.h.events.map((event) => event.vertical).sort()).toEqual(verticals);
            for (const event of clock.h.events)
                expect(event).toMatchObject({
                    userId: f.userId,
                    sourceType: 'SUBSCRIPTION',
                    change: 'CHANGED'
                });
            expect(clock.h.cancel).not.toHaveBeenCalled();
            expect(clock.h.beforeCancelCalls).toEqual([]);

            expect((await clock.run()).rows).toEqual([]);
            expect(clock.facts).toHaveLength(1);
            expect(clock.h.events).toHaveLength(3);
            expect(
                await tx.transaction((sp) =>
                    serviceEndS12ForPayer({ tx: sp, subscriptionId: f.payerId, now })
                )
            ).toEqual({ outcome: 'ALREADY_CANCELLED', subscriptionId: f.payerId });
            expect(await readAgreementEnd(tx, f)).toEqual(end);
        });
    });

    it.each([
        ['owner', 'CUSTOMER_CANCELLED'],
        ['admin', 'STAFF_CANCELLED'],
        ['provider', 'PROVIDER_CANCELLED'],
        ['job', 'PROVIDER_CANCELLED'],
        [null, 'PROVIDER_CANCELLED']
    ] as const)('names who ended it: decided by %s -> %s', async (actor, endReason) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedDue(tx);
            if (actor) {
                const decide = (type: 'owner' | 'admin' | 'provider' | 'job', day: string) =>
                    recordProviderCancellationDecided({
                        subscriptionId: f.payerId,
                        transition: 'S11',
                        decidedAt: new Date(`2001-05-${day}T10:00:00.000Z`),
                        actor: { type, id: f.userId },
                        correlationId: crypto.randomUUID(),
                        tx
                    });
                await decide(actor, '20');
                // An older decision by somebody else never wins over the latest one.
                await decide(actor === 'admin' ? 'owner' : 'admin', '10');
            }
            await clockRun(tx).run();
            expect((await readAgreementEnd(tx, f)).agreement).toMatchObject({
                status: 'ENDED',
                endReason
            });
        });
    });

    it('waits for the date, and refuses a row that is no payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedDue(tx, serviceEndFuture);
            const { subscriptionId } = await seedServiceEndPrincipal(tx, {
                userId: (await seedOrphanOwner(tx)).userId,
                vertical: 'venue',
                status: 'CANCEL_SCHEDULED',
                serviceEndsAt: serviceEndPast
            });
            const end = (id: string) => serviceEndS12ForPayer({ tx, subscriptionId: id, now });
            expect(await end(f.payerId)).toEqual({ outcome: 'NOT_DUE', subscriptionId: f.payerId });
            expect(await end(subscriptionId)).toEqual({
                outcome: 'NOT_APPLICABLE',
                subscriptionId
            });
            expect(await end(f.childIds[0] ?? '')).toMatchObject({ outcome: 'NOT_APPLICABLE' });
            await clockRun(tx).run();
            expect((await readAgreementEnd(tx, f)).agreement.status).toBe('ACTIVE');
        });
    });

    it('marks a child in an unexpected state and still ends the agreement', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedDue(tx);
            const [driftedId] = f.childIds;
            if (!driftedId) throw new Error('Missing child');
            // The core accepts every live origin of a cancellation: only a terminal one disagrees.
            await driftChild({ tx, childId: driftedId, status: 'ABANDONED' });
            const clock = clockRun(tx);
            await clock.run();
            const end = await readAgreementEnd(tx, f);
            expect(end.agreement.status).toBe('ENDED');
            expect(end.marks).toHaveLength(1);
            expect(end.marks[0]).toMatchObject({
                subscriptionId: driftedId,
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: null
            });
            expect(end.losses).toHaveLength(2);
            expect(clock.h.events).toHaveLength(2);
        });
    });

    it('goes on after an agreement that fails, which stays whole and due', async () => {
        await withServiceTestTransaction(async (tx) => {
            const broken = await seedDue(tx, new Date(serviceEndPast.getTime() - 1000));
            const healthy = await seedDue(tx);
            const { userId } = await seedOrphanOwner(tx);
            const { subscriptionId } = await seedServiceEndPrincipal(tx, {
                userId,
                vertical: 'venue',
                status: 'CANCEL_SCHEDULED',
                serviceEndsAt: serviceEndPast
            });
            // It fails at the very end, with payer, children and losses already written.
            const transition = agreementModel.transitionAgreement.bind(agreementModel);
            const spy = vi
                .spyOn(agreementModel, 'transitionAgreement')
                .mockImplementation(async (input) =>
                    input.agreementId === broken.agreementId ? false : transition(input)
                );
            const clock = clockRun(tx);
            const result = await clock.run().finally(() => spy.mockRestore());
            expect(result.principals).toEqual({ cancelled: 2, failed: 1 });
            expect(result.rows[0]).toMatchObject({
                subscriptionId: broken.payerId,
                phase: 'ACUERDO',
                outcome: 'FAILED'
            });
            const left = await readAgreementEnd(tx, broken);
            expect(left.payer.status).toBe('CANCEL_SCHEDULED');
            expect(left.agreement.status).toBe('ACTIVE');
            expect(left.children.every((child) => child.status === 'CANCEL_SCHEDULED')).toBe(true);
            expect(left.losses).toEqual([]);
            expect((await readAgreementEnd(tx, healthy)).agreement.status).toBe('ENDED');
            expect(clock.facts.map((fact) => fact.subscriptionId).sort()).toEqual(
                [healthy.payerId, subscriptionId].sort()
            );
        });
    });

    it('never lets a scheduled child hold back the complements of its owner', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedDue(tx);
            // The payer was recovered and its children were left behind, still scheduled.
            await tx
                .update(subscriptions)
                .set({ status: 'ACTIVE', serviceEndsAt: null })
                .where(eq(subscriptions.id, f.payerId));
            const { subscriptionId } = await seedServiceEndComplement(tx, {
                userId: f.userId,
                vertical: 'venue',
                status: 'CANCEL_SCHEDULED',
                serviceEndsAt: serviceEndPast
            });
            const result = await clockRun(tx).run();
            expect(result.rows.map((row) => row.subscriptionId)).toEqual([subscriptionId]);
            expect(result.complements).toEqual({ cancelled: 1, failed: 0 });
        });
    });
});

describe('S12 of an agreement payer on two real connections', () => {
    it('ends the agreement once when two clocks run together', async () => {
        const db = getServiceTestDb();
        const f = await db.transaction((tx) => seedDue(tx));
        const facts: SinkFact[] = [];
        const [one, two] = [clockRun(db, facts), clockRun(db, facts)];
        // Both have selected the payer before either can lock it.
        let clocks: Promise<unknown> = Promise.resolve();
        await db.transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId))
                .for('update');
            clocks = Promise.all([one.run(), two.run()]);
            await waitForBlockedWriter();
        });
        const results = (await clocks) as Awaited<ReturnType<typeof one.run>>[];
        expect(results.map((r) => r.principals.failed)).toEqual([0, 0]);
        expect(results.reduce((sum, r) => sum + r.principals.cancelled, 0)).toBe(1);
        expect(facts).toHaveLength(1);
        expect([...one.h.events, ...two.h.events].map((e) => e.vertical).sort()).toEqual(verticals);
        const end = await readAgreementEnd(db, f);
        expect(end.agreement.status).toBe('ENDED');
        expect(end.losses).toHaveLength(3);
        expect(end.marks).toEqual([]);
    });

    it.each([
        ['a staff cancellation', 'STAFF_CANCELLED'],
        ['a provider notice', 'ARREARS']
    ] as const)('keeps the end of %s that got there first', async (_name, cause) => {
        const db = getServiceTestDb();
        const f = await db.transaction((tx) => seedDue(tx));
        const clock = clockRun(db);
        let run: ReturnType<typeof clock.run> | undefined;
        const wrote = await cancelPayerAs({
            db,
            payerId: f.payerId,
            cause,
            now,
            whileLocked: async () => {
                run = clock.run();
                await waitForBlockedWriter();
            }
        });
        expect(wrote).toBe(true);
        expect((await run)?.rows).toMatchObject([
            { subscriptionId: f.payerId, outcome: 'ALREADY_CANCELLED' }
        ]);
        expect(clock.facts).toEqual([]);
        expect(clock.h.events).toEqual([]);
        const end = await readAgreementEnd(db, f);
        expect(end.agreement).toMatchObject({ status: 'ENDED', endReason: cause });
        expect(end.losses).toHaveLength(3);
    });

    it.each([
        'STAFF_CANCELLED',
        'ARREARS'
    ] as const)('ends once and without deadlock racing freely against %s', async (cause) => {
        const db = getServiceTestDb();
        for (let round = 0; round < 6; round += 1) {
            const f = await db.transaction((tx) => seedDue(tx));
            const clock = clockRun(db);
            const [run, wrote] = await Promise.all([
                clock.run(),
                cancelPayerAs({ db, payerId: f.payerId, cause, now })
            ]);
            expect(run.principals.failed).toBe(0);
            expect(run.principals.cancelled + Number(wrote)).toBe(1);
            expect(clock.facts).toHaveLength(run.principals.cancelled);
            const end = await readAgreementEnd(db, f);
            expect(end.agreement.endReason).toBe(wrote ? cause : 'PROVIDER_CANCELLED');
            expect(end.children.every((child) => child.status === 'CANCELLED')).toBe(true);
            expect(end.losses).toHaveLength(3);
            expect(end.marks).toEqual([]);
        }
    });

    it('never cuts nor deadlocks an agreement that is being activated', async () => {
        const db = getServiceTestDb();
        for (let round = 0; round < 6; round += 1) {
            const f = await db.transaction((tx) =>
                seedAgreement({ tx, state: 'PENDING', lines: threeLines })
            );
            // An activation locks the payer and then its children, never the agreement's end.
            const activate = db.transaction(async (tx) => {
                await tx
                    .update(subscriptions)
                    .set({ status: 'ACTIVE' })
                    .where(eq(subscriptions.id, f.payerId));
                await propagatePayerTransition({
                    tx,
                    payerSubscriptionId: f.payerId,
                    payerPreviousStatus: 'PENDING_AUTHORIZATION',
                    transition: { kind: 'ACTIVATED' },
                    now,
                    onMismatch: 'MARK'
                });
            });
            const [end] = await Promise.all([
                db.transaction((tx) =>
                    serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now })
                ),
                activate
            ]);
            expect(end.outcome).toBe('NOT_APPLICABLE');
            const after = await readAgreementEnd(db, f);
            expect([after.payer, ...after.children].map((row) => row.status)).toEqual([
                'ACTIVE',
                'ACTIVE',
                'ACTIVE',
                'ACTIVE'
            ]);
            expect(after.losses).toEqual([]);
        }
    });
});
