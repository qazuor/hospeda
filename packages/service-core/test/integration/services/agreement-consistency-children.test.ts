import {
    type DrizzleClient,
    domainEventModel,
    eq,
    inArray,
    SYSTEM_USER_ID,
    subscriptions
} from '@repo/db';
import { registerCaptureHook, unregisterCaptureHook } from '@repo/logger';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { runAgreementConsistencyCheck } from '../../../src/services/billing/agreement/agreement-consistency-check.ts';
import type { SubscriptionStatus } from '../../../src/services/billing/agreement/payer-transition.ts';
import {
    type AgreementFixtureState,
    driftChild,
    agreementFixtureNow as now,
    seedAgreement
} from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.ts';
import { seedPrincipal } from './support/addon-orphan-fixtures.ts';
import {
    cancelPayerAs,
    readAgreementEnd,
    seedSystemUser,
    threeLines,
    waitForBlockedWriter
} from './support/agreement-end-fixtures.ts';

afterAll(closeServiceTestPool);
afterEach(unregisterCaptureHook);

type Fixture = Awaited<ReturnType<typeof seedAgreement>>;

const seed = (tx: DrizzleClient, state: AgreementFixtureState) =>
    seedAgreement({ tx, state, lines: threeLines });

function childOf(f: Fixture, index: number): string {
    const id = f.childIds[index];
    if (!id) throw new Error('Missing child');
    return id;
}

/** Runs the check and keeps only what it did on this fixture: it sweeps the whole database. */
async function check(input: { db: DrizzleClient; of: readonly Fixture[]; dryRun?: boolean }) {
    const events: { userId: string; vertical: string; change: string }[] = [];
    const result = await runAgreementConsistencyCheck(
        { now, dryRun: input.dryRun ?? false, db: input.db },
        { coverageNotices: { emitCoverageChanged: async (event) => void events.push(event) } }
    );
    const ids = new Set<string>(input.of.flatMap((f) => [f.payerId, ...f.childIds]));
    const users = new Set<string>(input.of.map((f) => f.userId));
    const mine = (list: readonly string[]) => list.filter((id) => ids.has(id)).sort();
    return {
        dryRun: result.dryRun,
        marked: mine(result.misalignedChildren.subscriptionIds),
        closed: mine(result.orphanedChildren.subscriptionIds),
        failed: mine([
            ...result.misalignedChildren.failedPayerIds,
            ...result.orphanedChildren.failedPayerIds
        ]),
        events: events.filter((event) => users.has(event.userId))
    };
}

const openedEvents = async (tx: DrizzleClient, entityId: string) =>
    (await domainEventModel.findByEntity({ tx, entityType: 'subscription', entityId })).filter(
        (event) => event.eventType === 'reconciliation.mark_opened'
    );

describe('children of a live payer (HOS-3596, AC-6.4, AC-6.8)', () => {
    it('marks another status and another date, alerts, and writes no subscription', async () => {
        await withServiceTestTransaction(async (tx) => {
            const active = await seed(tx, 'ACTIVE');
            const scheduled = await seed(tx, 'CANCEL_SCHEDULED');
            const healthy = await seed(tx, 'GRACE');
            await driftChild({ tx, childId: childOf(active, 0), status: 'SUSPENDED' });
            // Closed under a payer that still pays for it: marked, never revived.
            await driftChild({ tx, childId: childOf(active, 1), status: 'CANCELLED' });
            await tx
                .update(subscriptions)
                .set({ serviceEndsAt: new Date(now.getTime() + 1) })
                .where(eq(subscriptions.id, childOf(scheduled, 2)));
            // An ordinary subscription of the same person, in a state no payer of theirs has.
            const ordinary = await seedPrincipal(tx, {
                userId: healthy.userId,
                vertical: 'partner',
                status: 'SUSPENDED'
            });
            const ids = [active, scheduled, healthy]
                .flatMap((f) => [f.payerId, ...f.childIds])
                .concat(ordinary.subscriptionId);
            const rows = () =>
                tx
                    .select()
                    .from(subscriptions)
                    .where(inArray(subscriptions.id, ids))
                    .orderBy(subscriptions.id);
            const before = await rows();
            const capture = vi.fn();
            registerCaptureHook(capture);

            const expected = [childOf(active, 0), childOf(active, 1), childOf(scheduled, 2)].sort();
            expect(await check({ db: tx, of: [active, scheduled, healthy] })).toEqual({
                dryRun: false,
                marked: expected,
                closed: [],
                failed: [],
                events: []
            });
            expect(await rows()).toEqual(before);
            const marks: Awaited<ReturnType<typeof readAgreementEnd>>['marks'] = [];
            for (const f of [active, scheduled, healthy])
                marks.push(...(await readAgreementEnd(tx, f)).marks);
            expect(marks.map((mark) => mark.subscriptionId).sort()).toEqual(expected);
            for (const mark of marks)
                expect(mark).toMatchObject({
                    reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                    liftedAt: null
                });
            const alerted = capture.mock.calls
                .map(([payload]) => (payload as { childId?: string }).childId)
                .filter((id) => id && ids.includes(id));
            expect(alerted.sort()).toEqual(expected);
        });
    });

    it('marks every child of a paused payer, which no agreement supports', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seed(tx, 'ACTIVE');
            await tx
                .update(subscriptions)
                .set({ status: 'PAUSED' })
                .where(inArray(subscriptions.id, [f.payerId, childOf(f, 0)]));
            expect((await check({ db: tx, of: [f] })).marked).toEqual([...f.childIds].sort());
        });
    });

    it('accumulates on the open mark, and a dry run writes nothing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seed(tx, 'ACTIVE');
            const ended = await seed(tx, 'CANCELLED');
            await driftChild({ tx, childId: childOf(f, 0), status: 'SUSPENDED' });
            await driftChild({ tx, childId: childOf(ended, 0), status: 'ACTIVE' });
            const before = await readAgreementEnd(tx, ended);
            expect(await check({ db: tx, of: [f, ended], dryRun: true })).toEqual({
                dryRun: true,
                marked: [childOf(f, 0)],
                closed: [childOf(ended, 0)],
                failed: [],
                events: []
            });
            expect((await readAgreementEnd(tx, f)).marks).toEqual([]);
            expect(await readAgreementEnd(tx, ended)).toEqual(before);

            await seedSystemUser(tx);
            await check({ db: tx, of: [f] });
            await check({ db: tx, of: [f] });
            const { marks } = await readAgreementEnd(tx, f);
            expect(marks).toHaveLength(1);
            expect(marks[0]?.liftedAt).toBeNull();
            expect(await openedEvents(tx, childOf(f, 0))).toHaveLength(2);
        });
    });
});

describe('live children of a terminal payer (HOS-3596, AC-6.14)', () => {
    it.each([
        ['CANCELLED', 'ACTIVE', 'CANCELLED'],
        ['CANCELLED', 'PENDING_AUTHORIZATION', 'CANCELLED'],
        ['CHARGE_DECLINED', 'GRACE_PERIOD', 'CHARGE_DECLINED'],
        ['CHARGE_DECLINED', 'PAUSED', 'CHARGE_DECLINED'],
        ['ABANDONED', 'PENDING_AUTHORIZATION', 'ABANDONED'],
        ['ABANDONED', 'SUSPENDED', 'CANCELLED']
    ] as const)('payer %s, child %s: closes it %s, marked and lifted', async (payer, child, target) => {
        await withServiceTestTransaction(async (tx) => {
            await seedSystemUser(tx);
            const f = await seed(tx, payer);
            const childId = childOf(f, 0);
            await driftChild({ tx, childId, status: child as SubscriptionStatus });
            const covered = child !== 'PENDING_AUTHORIZATION';
            const before = await readAgreementEnd(tx, f);
            expect(await check({ db: tx, of: [f] })).toEqual({
                dryRun: false,
                marked: [],
                closed: [childId],
                failed: [],
                events: covered
                    ? [
                          {
                              userId: f.userId,
                              vertical: 'venue',
                              sourceType: 'SUBSCRIPTION',
                              change: 'CHANGED'
                          }
                      ]
                    : []
            });
            const end = await readAgreementEnd(tx, f);
            expect(end.children.find((row) => row.id === childId)?.status).toBe(target);
            // The children that had already ended, the payer and the agreement stay as they were.
            const others = (rows: typeof end.children) => rows.filter((row) => row.id !== childId);
            expect(others(end.children)).toEqual(others(before.children));
            expect(end.payer).toEqual(before.payer);
            expect(end.agreement).toEqual(before.agreement);
            expect(end.losses.map((loss) => [loss.vertical, loss.lostAt])).toEqual(
                covered ? [['venue', now]] : []
            );
            expect(end.marks).toHaveLength(1);
            expect(end.marks[0]).toMatchObject({
                subscriptionId: childId,
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: now,
                liftedBy: SYSTEM_USER_ID
            });
            expect(await check({ db: tx, of: [f] })).toMatchObject({ closed: [], events: [] });
            expect(await readAgreementEnd(tx, f)).toEqual(end);
        });
    });

    it('lifts the mark that was already open, and dates the loss at an arrived end', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedSystemUser(tx);
            const f = await seed(tx, 'ACTIVE');
            const childId = childOf(f, 0);
            await driftChild({ tx, childId, status: 'SUSPENDED' });
            await check({ db: tx, of: [f] });
            const arrived = new Date(now.getTime() - 86_400_000);
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(inArray(subscriptions.id, [f.payerId, childOf(f, 1), childOf(f, 2)]));
            await tx
                .update(subscriptions)
                .set({ status: 'CANCEL_SCHEDULED', serviceEndsAt: arrived })
                .where(eq(subscriptions.id, childId));
            expect((await check({ db: tx, of: [f] })).closed).toEqual([childId]);
            const end = await readAgreementEnd(tx, f);
            expect(end.marks).toHaveLength(1);
            expect(end.marks[0]).toMatchObject({ liftedAt: now, liftedBy: SYSTEM_USER_ID });
            expect(end.losses.map((loss) => loss.lostAt)).toEqual([arrived]);
        });
    });

    it('goes on after an agreement that fails, which rolls back whole', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedSystemUser(tx);
            const pair = [await seed(tx, 'CANCELLED'), await seed(tx, 'CANCELLED')].sort((a, b) =>
                a.payerId < b.payerId ? -1 : 1
            );
            // The sweep goes by payer id: the broken one is always the first.
            const [broken, healthy] = pair;
            if (!broken || !healthy) throw new Error('Missing agreements');
            for (const f of pair)
                for (const childId of f.childIds)
                    await driftChild({ tx, childId, status: 'ACTIVE' });
            const [, lastId] = [...broken.childIds].sort();
            if (!lastId) throw new Error('Missing child');
            const findOpen = domainEventModel.insert.bind(domainEventModel);
            const spy = vi.spyOn(domainEventModel, 'insert').mockImplementation(async (input) => {
                if (input.entityId === lastId) throw new Error('event store down');
                return findOpen(input);
            });
            const result = await check({ db: tx, of: pair }).finally(() => spy.mockRestore());
            expect(result.failed).toEqual([broken.payerId]);
            expect(result.closed).toEqual([...healthy.childIds].sort());
            expect(result.events).toHaveLength(3);
            const left = await readAgreementEnd(tx, broken);
            expect(left.children.map((row) => row.status)).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
            expect(left.marks).toEqual([]);
            expect(left.losses).toEqual([]);
        });
    });
});

describe('the check on two real connections', () => {
    it('closes and marks once when two runs overlap', async () => {
        const db = getServiceTestDb();
        const { live, ended } = await db.transaction(async (tx) => {
            await seedSystemUser(tx);
            const fixtures = { live: await seed(tx, 'ACTIVE'), ended: await seed(tx, 'CANCELLED') };
            await driftChild({ tx, childId: childOf(fixtures.live, 0), status: 'SUSPENDED' });
            await driftChild({ tx, childId: childOf(fixtures.ended, 0), status: 'ACTIVE' });
            return fixtures;
        });
        // Both runs select the ended agreement before either can lock it.
        let runs: Promise<Awaited<ReturnType<typeof check>>[]> = Promise.resolve([]);
        await db.transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(inArray(subscriptions.id, [live.payerId, ended.payerId]))
                .for('update');
            runs = Promise.all([1, 2].map(() => check({ db, of: [live, ended] })));
            await waitForBlockedWriter();
        });
        const results = await runs;
        expect(results.flatMap((r) => r.failed)).toEqual([]);
        expect(results.flatMap((r) => r.closed)).toEqual([childOf(ended, 0)]);
        expect(results.flatMap((r) => r.events)).toHaveLength(1);
        expect((await readAgreementEnd(db, live)).marks).toHaveLength(1);
        const end = await readAgreementEnd(db, ended);
        expect(end.marks).toHaveLength(1);
        expect(end.losses).toHaveLength(1);
        // Leave nothing for other suites that share this database.
        await cancelPayerAs({ db, payerId: live.payerId, cause: 'STAFF_CANCELLED', now });
    });

    it('marks nothing on an agreement that ended while it waited for the payer', async () => {
        const db = getServiceTestDb();
        const f = await db.transaction(async (tx) => {
            await seedSystemUser(tx);
            const fixture = await seed(tx, 'ACTIVE');
            await driftChild({ tx, childId: childOf(fixture, 0), status: 'SUSPENDED' });
            return fixture;
        });
        let run: ReturnType<typeof check> | undefined;
        await cancelPayerAs({
            db,
            payerId: f.payerId,
            cause: 'STAFF_CANCELLED',
            now,
            whileLocked: async () => {
                run = check({ db, of: [f] });
                await waitForBlockedWriter();
            }
        });
        expect(await run).toMatchObject({ marked: [], closed: [], failed: [], events: [] });
        const end = await readAgreementEnd(db, f);
        expect(end.marks).toEqual([]);
        expect(end.losses).toHaveLength(3);
        expect(end.agreement.status).toBe('ENDED');
    });

    it('leaves to the closing check a payer that ended without one of its children', async () => {
        const db = getServiceTestDb();
        const f = await db.transaction(async (tx) => {
            await seedSystemUser(tx);
            const fixture = await seed(tx, 'ACTIVE');
            await driftChild({ tx, childId: childOf(fixture, 0), status: 'SUSPENDED' });
            return fixture;
        });
        let run: ReturnType<typeof check> | undefined;
        await db.transaction(async (tx) => {
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(inArray(subscriptions.id, [f.payerId, childOf(f, 1), childOf(f, 2)]));
            run = check({ db, of: [f] });
            await waitForBlockedWriter();
        });
        expect(await run).toMatchObject({ marked: [], closed: [childOf(f, 0)], failed: [] });
        expect(await openedEvents(db, childOf(f, 0))).toHaveLength(1);
        expect((await readAgreementEnd(db, f)).marks[0]).toMatchObject({ liftedAt: now });
    });
});
