/**
 * HOS-3383 (A4.11: AC-8.6 branches 1 to 4, AC-8.18, AC-5.8): withdrawing or replacing an offer
 * with a pending checkout closes that attempt, or refuses to touch it.
 */
import * as db from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { abandonPendingAgreementPayer } from '../../../src/services/billing/agreement/abandon-pending-agreement-payer.js';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import {
    closeOfferedCardPayerInTx,
    prepareOfferedCardPayerClosure
} from '../../../src/services/billing/agreement/close-offered-card-payer.js';
import { runOurCancellationRetry } from '../../../src/services/billing/reconciliation/sweep/our-cancellation-retry.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    mailsOf,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { hoursFromNow, insertPayer, seedCreateKey } from './support/agreement-link-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const PENDING = [...Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION'), 'OFFERED', 'OFFERED'];
const ABANDONED = [...Array.from({ length: 3 }, () => 'ABANDONED'), 'OFFERED', 'OFFERED'];

/** The stored result of each kind of answer to a creation. */
const REFUSED = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED', refusal: 'NOT_CREATED' };
const BARE_REJECTION = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' };
const AMBIGUOUS_EARLIER = { ...REFUSED, ambiguousEarlier: true };
const THROTTLED = { outcome: 'THROTTLED_BY_PROVIDER', code: 'RATE_LIMITED' };
const APPLIED = {
    authorizationId: 'pre-x',
    applied: true,
    checkoutUrl: 'https://mp.example.test/'
};

/** An offer whose payer holds the given creation keys, oldest first. */
async function pendingOffer(
    input: {
        readonly keys?: readonly unknown[];
        readonly linked?: boolean;
        readonly approved?: boolean;
    } = {}
) {
    const { keys = [APPLIED], linked = true, approved = false } = input;
    const f = await linkedAgreement({
        state: 'PENDING',
        lines: [{ vertical: 'venue' }, { vertical: 'partner' }],
        approved
    });
    if (!linked)
        await getServiceTestDb()
            .delete(db.providerLinks)
            .where(db.eq(db.providerLinks.subscriptionId, f.payerId));
    for (const [index, result] of keys.entries())
        await seedCreateKey({
            payerId: f.payerId,
            result,
            createdAt: hoursFromNow(index - keys.length)
        });
    const actor = await staffActor();
    const recording = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    const prepare = (by = actor) =>
        prepareOfferedCardPayerClosure({ payer: { id: f.payerId }, actor: by }, recording.ports);
    /** The writing half, as the withdraw or replace transaction runs it. */
    const close = (plan: Awaited<ReturnType<typeof prepare>>, by = actor) =>
        getServiceTestDb().transaction(async (tx) => {
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            return closeOfferedCardPayerInTx(
                { tx, scopeLock, plan, actor: by, now: f.clock.now() },
                recording.ports
            );
        });
    return {
        ...recording,
        f,
        actor,
        prepare,
        close,
        read: vi.spyOn(f.provider, 'readAuthorization'),
        cancel: vi.spyOn(f.provider, 'cancel')
    };
}
type Offer = Awaited<ReturnType<typeof pendingOffer>>;

const s40Of = (o: Offer) => decisionsOf({ payerId: o.f.payerId, reason: 'S40' });
const providerStatus = async ({ f }: Offer) =>
    (await f.provider.readAuthorization({ authorizationId: f.authorizationId })).snapshot.status;
async function expectUntouched(o: Offer) {
    expect(await statusesOf(o.f)).toEqual(PENDING);
    expect(await s40Of(o)).toEqual([]);
    expect(o.cancel).not.toHaveBeenCalled();
}
const abandon = (o: Offer) =>
    getServiceTestDb().transaction((tx) =>
        abandonPendingAgreementPayer({
            tx,
            payer: { id: o.f.payerId },
            onMismatch: 'MARK',
            now: o.f.clock.now()
        })
    );

/** Runs the real sweep over the rows of one customer only. */
async function retrySweep(o: Offer) {
    const page = db.reconciliationInventoryModel.listCancellationRetryPage.bind(
        db.reconciliationInventoryModel
    );
    let read = false;
    vi.spyOn(db.reconciliationInventoryModel, 'listCancellationRetryPage').mockImplementation(
        async (query) => {
            if (read) return [];
            read = true;
            return (await page({ ...query, limit: 10_000 })).filter(
                ({ subscription }) => subscription.userId === o.f.userId
            );
        }
    );
    return runOurCancellationRetry({ correlationId: crypto.randomUUID(), pageSize: 100 }, o.ports);
}

describe('AC-8.6 which branch the attempt takes', () => {
    it.each([
        ['branch 1: the creation is still in flight', [null], true],
        ['branch 1: a retry in flight after a definitive refusal', [REFUSED, null], false],
        ['branch 4: a bare rejection', [BARE_REJECTION], false],
        ['branch 4: a throttle', [THROTTLED], false],
        ['branch 4: a refusal after an ambiguous one', [BARE_REJECTION, AMBIGUOUS_EARLIER], false],
        ['branch 4: an earlier refusal hides nothing', [REFUSED, THROTTLED], false],
        ['branch 4: applied but no link was stored', [APPLIED], false],
        ['no creation key at all', [], false]
    ] as const)('%s refuses and writes nothing', async (_name, keys, linked) => {
        const o = await pendingOffer({ keys, linked });
        await expect(o.prepare()).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
        });
        expect(o.read).not.toHaveBeenCalled();
        await expectUntouched(o);
    });

    it('branch 2: a definitive refusal closes locally, with no provider call or decision', async () => {
        // Arrange: the newest of two keys is the one that counts.
        const o = await pendingOffer({ keys: [THROTTLED, REFUSED], linked: false });

        // Act
        const plan = await o.prepare();
        const closure = await o.close(plan);
        await closure.afterCommit();

        // Assert
        expect(plan.kind).toBe('LOCAL_ONLY');
        expect(closure.outcome).toBe('ABANDONED');
        expect(await statusesOf(o.f)).toEqual(ABANDONED);
        expect(await s40Of(o)).toEqual([]);
        expect(o.read).not.toHaveBeenCalled();
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it('branch 3: a pending preapproval is abandoned first and cancelled after the commit', async () => {
        // Arrange
        const o = await pendingOffer();

        // Act
        const plan = await o.prepare();
        const readsBefore = o.read.mock.calls.length;
        const closure = await o.close(plan);

        // Assert: committed, decided, and the provider was not called under the locks.
        expect(plan.kind).toBe('CANCEL_AT_PROVIDER');
        expect(await statusesOf(o.f)).toEqual(ABANDONED);
        const [decision, ...more] = await s40Of(o);
        expect(more).toEqual([]);
        expect(decision).toMatchObject({ actorType: 'admin', actorId: o.actor.id });
        expect(o.read).toHaveBeenCalledTimes(readsBefore);
        expect(o.cancel).not.toHaveBeenCalled();

        await closure.afterCommit();
        expect(o.cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: o.f.authorizationId });
        expect(await providerStatus(o)).toBe('cancelled');
        expect(
            await mailsOf({ userId: o.f.userId, template: 'billing.attempt-cancelled-cancel' })
        ).toHaveLength(1);
        expect(o.coverage).toEqual([]);
    });

    it('branch 3: a preapproval already cancelled closes without another call', async () => {
        const o = await pendingOffer();
        await o.f.provider.cancel({ authorizationId: o.f.authorizationId });
        o.cancel.mockClear();
        await (await o.close(await o.prepare())).afterCommit();
        expect(await statusesOf(o.f)).toEqual(ABANDONED);
        expect(await s40Of(o)).toHaveLength(1);
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it('branch 3: the customer already authorized, so the act is refused', async () => {
        const o = await pendingOffer({ approved: true });
        await expect(o.prepare()).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        await expectUntouched(o);
    });

    it('branch 3: a read of somebody else, or no read at all, writes nothing', async () => {
        const o = await pendingOffer();
        const real = await o.f.provider.readAuthorization({
            authorizationId: o.f.authorizationId
        });
        o.read.mockResolvedValueOnce({
            ...real,
            snapshot: { ...real.snapshot, reference: crypto.randomUUID() }
        });
        await expect(o.prepare()).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_AUTHORIZING' });
        o.read.mockRejectedValueOnce(new Error('provider down'));
        await expect(o.prepare()).rejects.toThrow('provider down');
        await expectUntouched(o);
    });

    it('a payer that is already active is refused; an abandoned one leaves nothing to close', async () => {
        const o = await pendingOffer();
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'ACTIVE' })
            .where(db.eq(db.subscriptions.id, o.f.payerId));
        await expect(o.prepare()).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_AUTHORIZING' });
        const p = await pendingOffer();
        await abandon(p);
        expect((await p.prepare()).kind).toBe('ALREADY_ABANDONED');
        expect(p.read).not.toHaveBeenCalled();
    });

    it('is only for a CARD agreement payer', async () => {
        const o = await pendingOffer();
        await expect(
            prepareOfferedCardPayerClosure(
                { payer: { id: o.f.childIds[0] ?? '' }, actor: o.actor },
                o.ports
            )
        ).rejects.toThrow('Only a CARD agreement payer');
    });

    it('is not for another CARD subscription of the same customer', async () => {
        const o = await pendingOffer();
        const [other] = await getServiceTestDb()
            .insert(db.subscriptions)
            .values({
                userId: o.f.userId,
                vertical: 'venue',
                class: 'COMPLEMENTO',
                paymentMethod: 'CARD',
                status: 'ABANDONED'
            })
            .returning({ id: db.subscriptions.id });
        await expect(
            prepareOfferedCardPayerClosure(
                { payer: { id: other?.id ?? '' }, actor: o.actor },
                o.ports
            )
        ).rejects.toThrow('Only a CARD agreement payer');
    });
});

describe('AC-8.18 what changed between the read and the locks', () => {
    /** The closure is refused with everything as the change left it. */
    async function expectRefused(o: Offer, plan: Awaited<ReturnType<Offer['prepare']>>) {
        await expect(o.close(plan)).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        expect(await s40Of(o)).toEqual([]);
        expect(o.cancel).not.toHaveBeenCalled();
    }

    it('S3 abandoned the payer: there is nothing left to close and it is no error', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        await abandon(o);
        const closure = await o.close(plan);
        await closure.afterCommit();
        expect(closure.outcome).toBe('ALREADY_ABANDONED');
        expect(await statusesOf(o.f)).toEqual(ABANDONED);
        expect(await s40Of(o)).toEqual([]);
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it('the customer started again after that: the new attempt is never left behind', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        await abandon(o);
        const next = await insertPayer(o.f);
        await expectRefused(o, plan);
        const [row] = await getServiceTestDb()
            .select()
            .from(db.subscriptions)
            .where(db.eq(db.subscriptions.id, next));
        expect(row?.status).toBe('PENDING_AUTHORIZATION');
    });

    it('the payer activated', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'ACTIVE' })
            .where(db.eq(db.subscriptions.id, o.f.payerId));
        await expectRefused(o, plan);
        expect((await agreementState(o.f)).payer.status).toBe('ACTIVE');
    });

    it('a retry minted a new key', async () => {
        const o = await pendingOffer({ keys: [REFUSED], linked: false });
        const plan = await o.prepare();
        await seedCreateKey({ payerId: o.f.payerId, result: null });
        await expectRefused(o, plan);
        expect(await statusesOf(o.f)).toEqual(PENDING);
    });

    it('another key, completed at the same instant', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        await getServiceTestDb()
            .update(db.idempotencyKeys)
            .set({ key: crypto.randomUUID() })
            .where(db.eq(db.idempotencyKeys.subjectId, o.f.payerId));
        await expectRefused(o, plan);
        expect(await statusesOf(o.f)).toEqual(PENDING);
    });

    it('the same key completed at another instant', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        await getServiceTestDb()
            .update(db.idempotencyKeys)
            .set({ completedAt: hoursFromNow(1) })
            .where(db.eq(db.idempotencyKeys.subjectId, o.f.payerId));
        await expectRefused(o, plan);
        expect(await statusesOf(o.f)).toEqual(PENDING);
    });

    it('the preapproval behind the payer is another one', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        await getServiceTestDb()
            .update(db.providerLinks)
            .set({ providerId: crypto.randomUUID() })
            .where(db.eq(db.providerLinks.subscriptionId, o.f.payerId));
        await expectRefused(o, plan);
        expect(await statusesOf(o.f)).toEqual(PENDING);
    });

    it.each(['version', 'agreement'] as const)('the %s is no longer offered', async (what) => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        const now = o.f.clock.now();
        if (what === 'version')
            await getServiceTestDb()
                .update(db.agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: now })
                .where(db.eq(db.agreementVersions.id, o.f.versionId));
        else
            await getServiceTestDb()
                .update(db.agreements)
                .set({ status: 'WITHDRAWN', endedAt: now, endReason: 'WITHDRAWN' })
                .where(db.eq(db.agreements.id, o.f.agreementId));
        await expectRefused(o, plan);
        expect((await agreementState(o.f)).payer.status).toBe('PENDING_AUTHORIZATION');
    });

    it('throws when the lock held is the one of another agreement', async () => {
        const o = await pendingOffer();
        const other = await pendingOffer();
        const plan = await o.prepare();
        await expect(other.close(plan)).rejects.toThrow('scope lock does not match');
        await expectUntouched(o);
    });

    it('a failed decision rolls the payer and the children back', async () => {
        const o = await pendingOffer();
        const plan = await o.prepare();
        vi.spyOn(db.domainEventModel, 'insert').mockRejectedValueOnce(new Error('event failed'));
        await expect(o.close(plan)).rejects.toThrow('event failed');
        await expectUntouched(o);
    });
});

describe('what is left after the commit', () => {
    it.each([
        'throws',
        'loses the answer',
        'never starts because the notice failed'
    ] as const)('a cancel that %s is retried by the sweep', async (how) => {
        // Arrange
        const o = await pendingOffer();
        const closure = await o.close(await o.prepare());
        if (how === 'throws') o.cancel.mockRejectedValueOnce(new Error('provider down'));
        else if (how === 'loses the answer') o.read.mockRejectedValueOnce(new Error('timeout'));
        else
            vi.spyOn(o.ports.beforeCancelNotice, 'beforeCancel').mockRejectedValueOnce(
                new Error('outbox down')
            );

        // Act
        await expect(closure.afterCommit()).resolves.toBeUndefined();

        // Assert: the decision keeps the preapproval in sight until it is cancelled.
        expect(await s40Of(o)).toHaveLength(1);
        expect(await retrySweep(o)).toMatchObject({ rowsRead: 1, rowsFailed: 0 });
        expect(await providerStatus(o)).toBe('cancelled');
        expect(
            await mailsOf({ userId: o.f.userId, template: 'billing.attempt-cancelled-cancel' })
        ).toHaveLength(1);
    });

    it('AC-5.8 a charge credited on the abandoned payer hangs on a mark and activates nothing', async () => {
        // Arrange
        const o = await pendingOffer();
        const closure = await o.close(await o.prepare());
        o.cancel.mockRejectedValue(new Error('provider down'));
        await closure.afterCommit();
        await o.f.provider.approve({ authorizationId: o.f.authorizationId });
        o.f.clock.advance({ ms: 60_000 });

        // Act
        const { recorded } = await creditedCharge(o.f, o.ports);

        // Assert
        expect(recorded.outcome).toBe('CREDITED');
        const [payment] = await getServiceTestDb()
            .select()
            .from(db.payments)
            .where(db.eq(db.payments.subscriptionId, o.f.payerId));
        expect(payment?.status).toBe('SUCCEEDED');
        const marks = await getServiceTestDb()
            .select({
                reason: db.reconciliationMarks.reason,
                subscriptionId: db.reconciliationMarks.subscriptionId
            })
            .from(db.reconciliationMarkPayments)
            .innerJoin(
                db.reconciliationMarks,
                db.eq(db.reconciliationMarks.id, db.reconciliationMarkPayments.markId)
            )
            .where(db.eq(db.reconciliationMarkPayments.paymentId, payment?.id ?? ''));
        expect(marks).toEqual([
            { reason: 'COBRO_POSTERIOR_A_LA_BAJA', subscriptionId: o.f.payerId }
        ]);
        expect(await s40Of(o)).toHaveLength(1);
        expect(await statusesOf(o.f)).toEqual(ABANDONED);
    });

    it('a drifted child is forced and its lost coverage is announced', async () => {
        // Arrange
        const o = await pendingOffer();
        const childId = o.f.childIds[0] ?? '';
        await getServiceTestDb().transaction((tx) => driftChild({ tx, childId, status: 'ACTIVE' }));

        // Act
        const closure = await o.close(await o.prepare());
        expect(o.coverage).toEqual([]);
        await closure.afterCommit();

        // Assert
        const { payer, children } = await agreementState(o.f);
        expect(payer.status).toBe('ABANDONED');
        // A repaired child ends CANCELLED; the one that followed the payer is ABANDONED.
        expect(children.map((child) => [child.id === childId, child.status]).sort()).toEqual([
            [false, 'ABANDONED'],
            [true, 'CANCELLED']
        ]);
        expect(o.coverage.map((event) => event.vertical)).toEqual(['venue']);
    });
});

describe('who may close it', () => {
    it('the customer of the agreement never acts on it as staff', async () => {
        const o = await pendingOffer();
        const self = { ...o.actor, id: o.f.userId };
        const refused = { code: 'FORBIDDEN', reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };
        await expect(o.prepare(self)).rejects.toMatchObject(refused);
        expect(o.read).not.toHaveBeenCalled();
        const plan = await o.prepare();
        await expect(o.close(plan, self)).rejects.toMatchObject(refused);
        await expectUntouched(o);
    });
});
