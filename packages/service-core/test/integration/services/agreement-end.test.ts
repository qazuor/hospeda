/**
 * HOS-3389 (A4.15): staff ends an agreement now (S52) or at the end of the paid period (S11).
 * AC-8.8, AC-6.3 (S52), AC-6.13 (forced child), AC-5.9 (the decision the crossing rule reads).
 */
import * as db from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    endAgreement,
    previewAgreementEndModes
} from '../../../src/services/billing/agreement/end-agreement.service.js';
import { lockCustomerRow } from '../../../src/services/billing/agreement/lock-customer-row.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    ENDED,
    endableAgreement,
    mailsOf,
    ownerActor,
    SCHEDULED,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { readAgreementEnd } from './support/agreement-end-fixtures.js';
import {
    holdTransaction,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const refundCount = async () => (await getServiceTestDb().select().from(db.refunds)).length;

/** A committed live agreement and the staff member ending it. */
async function setup(input: Parameters<typeof endableAgreement>[0] = {}) {
    const agreement = await endableAgreement(input);
    return { ...agreement, actor: await staffActor() };
}

const notAvailable = (allowedModes: readonly string[]) => ({
    reason: 'AGREEMENT_END_MODE_NOT_AVAILABLE',
    details: { allowedModes }
});

describe('S52: IMMEDIATE ends payer, children and agreement at once', () => {
    it.each([
        'ACTIVE',
        'GRACE',
        'SUSPENDED',
        'CANCEL_SCHEDULED'
    ] as const)('from %s, writing before cancelling and refunding nothing', async (state) => {
        const { f, actor, ports, facts, coverage } = await setup({ state });
        const refunds = await refundCount();
        const seenAtCancel: unknown[] = [];
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (call) => {
            seenAtCancel.push(await statusesOf(f));
            return realCancel(call);
        });

        const result = await endAgreement(
            { actor, agreementId: f.agreementId, mode: 'IMMEDIATE' },
            ports
        );

        expect(result).toEqual({
            mode: 'IMMEDIATE',
            subscriptionId: f.payerId,
            cancelCall: 'CONFIRMED'
        });
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement).toMatchObject({ endReason: 'STAFF_CANCELLED' });
        expect(end.payer.serviceEndsAt).toEqual(f.clock.now());
        expect(end.losses).toHaveLength(3);
        expect(end.marks).toEqual([]);
        expect(seenAtCancel).toEqual([ENDED]);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S52' })).toEqual([
            expect.objectContaining({ actorType: 'admin', actorId: actor.id })
        ]);
        expect(coverage).toHaveLength(3);
        expect(facts).toEqual([
            expect.objectContaining({
                kind: 'SUBSCRIPTION_CANCELLED',
                subscriptionId: f.payerId,
                path: 'AGREEMENT_ENDED',
                cancelledBy: 'ADMIN',
                wasScheduled: state === 'CANCEL_SCHEDULED'
            })
        ]);
        expect(
            await mailsOf({ userId: f.userId, template: 'billing.direct-cancellation' })
        ).toHaveLength(1);
        expect(await refundCount()).toBe(refunds);
    });

    it('is not refused by a drifted child: it is forced, marked and lifted', async () => {
        const { f, actor, ports } = await setup();
        const [drifted] = f.childIds;
        await getServiceTestDb().transaction((tx) =>
            driftChild({ tx, childId: drifted as string, status: 'SUSPENDED' })
        );

        await endAgreement({ actor, agreementId: f.agreementId, mode: 'IMMEDIATE' }, ports);

        expect(await statusesOf(f)).toEqual(ENDED);
        const marks = await getServiceTestDb()
            .select()
            .from(db.reconciliationMarks)
            .where(db.eq(db.reconciliationMarks.subscriptionId, drifted as string));
        expect(marks).toEqual([expect.objectContaining({ liftedBy: actor.id })]);
    });

    it('stays ended when the provider call fails, with the decision left to retry', async () => {
        const { f, actor, ports } = await setup();
        vi.spyOn(f.provider, 'cancel').mockRejectedValue(new Error('provider down'));

        const result = await endAgreement(
            { actor, agreementId: f.agreementId, mode: 'IMMEDIATE' },
            ports
        );

        expect(result).toMatchObject({ cancelCall: 'PENDING' });
        expect(await statusesOf(f)).toEqual(ENDED);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S52' })).toHaveLength(1);
    });
});

describe('a failure after the commit', () => {
    it('never turns a committed end into an error', async () => {
        const { f, actor, ports } = await setup();
        vi.spyOn(ports.beforeCancelNotice, 'beforeCancel').mockRejectedValue(new Error('outbox'));

        const result = await endAgreement(
            { actor, agreementId: f.agreementId, mode: 'IMMEDIATE' },
            ports
        );

        expect(result).toMatchObject({ cancelCall: 'PENDING' });
        expect(await statusesOf(f)).toEqual(ENDED);
    });
});

describe('SCHEDULED runs S11 with staff authority', () => {
    it('schedules once and answers the same end when repeated', async () => {
        const { f, actor, ports } = await setup();
        const act = () =>
            endAgreement({ actor, agreementId: f.agreementId, mode: 'SCHEDULED' }, ports);

        const first = await act();
        const again = await act();

        expect(first).toMatchObject({ mode: 'SCHEDULED', cancellation: { outcome: 'SCHEDULED' } });
        expect(again).toMatchObject({
            cancellation: {
                outcome: 'ALREADY_SCHEDULED',
                serviceEndsAt:
                    first.mode === 'SCHEDULED' ? first.cancellation.serviceEndsAt : undefined
            }
        });
        expect(await statusesOf(f)).toEqual(SCHEDULED);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S11' })).toHaveLength(1);
    });
});

describe('refusals write nothing', () => {
    it.each(['GRACE', 'SUSPENDED'] as const)('offers only IMMEDIATE from %s', async (state) => {
        const { f, actor, ports } = await setup({ state });
        const before = await statusesOf(f);

        await expect(
            endAgreement({ actor, agreementId: f.agreementId, mode: 'SCHEDULED' }, ports)
        ).rejects.toMatchObject(notAvailable(['IMMEDIATE']));
        expect(await previewAgreementEndModes({ actor, agreementId: f.agreementId })).toEqual({
            allowedModes: ['IMMEDIATE']
        });
        expect(await statusesOf(f)).toEqual(before);
    });

    it.each([
        ['with a pending payer', 'CARD', 'PENDING'],
        ['MANUAL, active', 'MANUAL', 'ACTIVE']
    ] as const)('offers no mode for an agreement %s', async (_name, paymentMethod, state) => {
        const actor = await staffActor();
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, paymentMethod, state })
        );
        const { ports } = await endableAgreement();

        for (const mode of ['SCHEDULED', 'IMMEDIATE'] as const)
            await expect(
                endAgreement({ actor, agreementId: f.agreementId, mode }, ports)
            ).rejects.toMatchObject(notAvailable([]));
        const [payer] = await getServiceTestDb()
            .select()
            .from(db.subscriptions)
            .where(db.eq(db.subscriptions.id, f.payerId));
        expect(payer?.status).not.toBe('CANCELLED');
    });

    it('answers AGREEMENT_NOT_LIVE once ended, and hides ids from outsiders', async () => {
        const { f, actor, ports } = await setup();
        await expect(
            previewAgreementEndModes({
                actor: ownerActor(f.userId),
                agreementId: crypto.randomUUID()
            })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            previewAgreementEndModes({
                actor: { ...actor, id: f.userId },
                agreementId: f.agreementId
            })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            previewAgreementEndModes({ actor, agreementId: crypto.randomUUID() })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });

        await endAgreement({ actor, agreementId: f.agreementId, mode: 'IMMEDIATE' }, ports);

        await expect(
            endAgreement({ actor, agreementId: f.agreementId, mode: 'IMMEDIATE' }, ports)
        ).rejects.toMatchObject({ reason: 'AGREEMENT_NOT_LIVE' });
    });
});

describe('two agreements of one customer', () => {
    it('ends the old one without touching the new offer, which has no mode', async () => {
        const { f, actor, ports } = await setup({ state: 'CANCEL_SCHEDULED' });
        const next = await getServiceTestDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId: f.userId,
                state: 'PENDING',
                lines: [{ vertical: 'experience' }]
            })
        );
        const before = await statusesOf(next);

        await endAgreement({ actor, agreementId: f.agreementId, mode: 'IMMEDIATE' }, ports);

        expect(await statusesOf(next)).toEqual(before);
        await expect(
            previewAgreementEndModes({ actor, agreementId: next.agreementId })
        ).resolves.toEqual({ allowedModes: [] });
    });
});

describe('the decision is taken under the locks', () => {
    it.each([
        'the customer row',
        'the payer row'
    ] as const)('re-reads after waiting on %s and refuses what changed meanwhile', async (lock) => {
        const { f, actor, ports } = await setup();
        const cancel = vi.spyOn(f.provider, 'cancel');
        const cancelPayer = (tx: ReturnType<typeof getServiceTestDb>) =>
            tx
                .update(db.subscriptions)
                .set({ status: 'CANCELLED' })
                .where(db.eq(db.subscriptions.id, f.payerId));
        const holder = holdTransaction(async (tx) => {
            if (lock === 'the customer row') await lockCustomerRow({ tx, userId: f.userId });
            else await cancelPayer(tx);
        });
        await holder.ready;
        const act = endAgreement(
            { actor, agreementId: f.agreementId, mode: 'IMMEDIATE' },
            ports
        ).catch((error: unknown) => error);
        await waitForLockWaiters();
        // The customer lock guards no payer row by itself: the change commits from outside it.
        if (lock === 'the customer row') await cancelPayer(getServiceTestDb());
        await holder.release();

        expect(await act).toMatchObject(notAvailable([]));
        expect(cancel).not.toHaveBeenCalled();
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S52' })).toEqual([]);
    });
});
