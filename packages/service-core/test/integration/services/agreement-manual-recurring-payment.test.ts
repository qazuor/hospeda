// HOS-3408 (A4b.10): registering a later installment takes a MANUAL agreement out of grace and
// schedules the next one. ACTIVE -> GRACE_PERIOD -> ACTIVE is its normal month.
import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import { coveredPeriods, eq, manualPaymentModel, receipts, users } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import type { SinkFact } from '../../../src/services/billing/facts/billing-fact-sink.js';
import { expireManualGraces } from '../../../src/services/billing/subscription/expire-manual-grace.service.js';
import { registerManualPayment } from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import { sendGraceReminders } from '../../../src/services/billing/subscription/send-grace-reminders.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    holdTransaction,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    activeManualAgreement,
    installmentsOfPayer,
    MANUAL_DUE,
    MANUAL_OPENED,
    MANUAL_SUSPENDS,
    openInstallmentOf,
    retireManualAgreements,
    staffActor
} from './support/agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** An agreement in grace with its installment of February open. */
async function inGrace(cycle: 'monthly' | 'annual' = 'monthly') {
    const f = await activeManualAgreement({ cycle });
    const opened = await openInstallmentOf(f);
    const actor = staffActor();
    await getServiceTestDb()
        .insert(users)
        .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
    const coverage: CoverageChangedEvent[] = [];
    const facts: SinkFact[] = [...opened.facts];
    const register = (at: Date, manualPaymentId = opened.manualPaymentId) =>
        registerManualPayment(
            { actor, subscriptionId: f.payerId, manualPaymentId },
            {
                clock: { now: () => at },
                coverageNotices: {
                    emitCoverageChanged: async (event: CoverageChangedEvent) =>
                        void coverage.push(event)
                },
                billingFacts: { emit: (fact: SinkFact) => void facts.push(fact) }
            }
        );
    return { f, coverage, facts, register };
}

async function expectPaid(s: Awaited<ReturnType<typeof inGrace>>) {
    const state = await agreementState(s.f);
    const rows = [state.payer, ...state.children];
    expect(rows.map((row) => row.status)).toEqual(Array(4).fill('ACTIVE'));
    expect(rows.map((row) => row.graceEndsAt)).toEqual(Array(4).fill(null));
    expect(state.losses).toEqual([]);
    expect(s.coverage).toEqual([]);
}

describe('registering a later installment of a MANUAL agreement', () => {
    it.each([
        ['on the 2nd', '2027-02-02T15:00:00.000Z'],
        ['on the 10th at 23:59:59.999', '2027-02-11T02:59:59.999Z'],
        ['on the 11th before the expiry run', '2027-02-11T03:20:00.000Z']
    ])('paid %s returns to ACTIVE and keeps its 1st', async (_name, at) => {
        const s = await inGrace();

        const result = await s.register(new Date(at));

        const next = new Date('2027-03-01T03:00:00.000Z');
        expect(result).toMatchObject({ effect: 'S5', nextChargeAt: next });
        await expectPaid(s);
        expect((await agreementState(s.f)).payer.nextChargeAt).toEqual(next);
        const [installment] = await installmentsOfPayer(s.f.payerId);
        expect(installment).toMatchObject({ status: 'REGISTERED', periodStart: MANUAL_DUE });
    });

    it('charges an annual agreement again a year after its 1st', async () => {
        const s = await inGrace('annual');

        const result = await s.register(new Date('2027-02-09T15:00:00.000Z'));

        expect(result.nextChargeAt).toEqual(new Date('2028-02-01T03:00:00.000Z'));
    });

    it('emits one GRACE_STARTED and one RECOVERED per cycle, on the payer', async () => {
        const s = await inGrace();
        await s.register(new Date('2027-02-02T15:00:00.000Z'));
        const second = await openInstallmentOf(s.f, new Date('2027-03-01T03:13:00.000Z'));
        s.facts.push(...second.facts);
        await s.register(new Date('2027-03-03T15:00:00.000Z'), second.manualPaymentId);

        expect(s.facts.map((fact) => fact.kind)).toEqual([
            'GRACE_STARTED',
            'RECOVERED',
            'GRACE_STARTED',
            'RECOVERED'
        ]);
        for (const fact of s.facts) {
            expect(fact).toMatchObject({
                subscriptionClass: 'ACUERDO',
                subscriptionId: s.f.payerId,
                lineCount: 3
            });
            expect(fact).not.toHaveProperty('vertical');
        }
        await expectPaid(s);
    });

    it('leaves nothing for the expiry job or the grace reminder', async () => {
        const s = await inGrace();
        await s.register(new Date('2027-02-02T15:00:00.000Z'));
        const before = await agreementState(s.f);
        const find = manualPaymentModel.findManualGracesDue.bind(manualPaymentModel);
        const due = await find({ now: MANUAL_SUSPENDS, limit: 10_000 });
        const at = new Date(MANUAL_SUSPENDS.getTime() - 86_400_000);

        await expireManualGraces(
            { pageSize: 1000 },
            {
                clock: { now: () => MANUAL_OPENED },
                beforeCancelNotice: outboxBeforeCancelNotice()
            }
        );
        await sendGraceReminders({ limit: 500 }, { clock: { now: () => at } });

        expect(due.filter((row) => row.userId === s.f.userId)).toEqual([]);
        const after = await agreementState(s.f);
        expect(after.payer.status).toBe('ACTIVE');
        expect(after.mails.map((mail) => mail.template).sort()).toEqual(
            before.mails.map((mail) => mail.template).sort()
        );
    });

    it('refuses to register it twice', async () => {
        const s = await inGrace();
        await s.register(new Date('2027-02-02T15:00:00.000Z'));

        await expect(s.register(new Date('2027-02-03T15:00:00.000Z'))).rejects.toMatchObject({
            reason: 'MANUAL_PAYMENT_NOT_AWAITING'
        });
    });
});

/** Queues both acts behind the agreement's lock, in this order, then lets them run. */
async function race<A, B>(
    s: Awaited<ReturnType<typeof inGrace>>,
    first: () => Promise<A>,
    second: () => Promise<B>
) {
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

/** Covered periods and receipts of the payer. */
async function moneyRows(s: Awaited<ReturnType<typeof inGrace>>) {
    const db = getServiceTestDb();
    const [installment] = await installmentsOfPayer(s.f.payerId);
    if (!installment) throw new Error('No installment');
    const covered = await db
        .select()
        .from(coveredPeriods)
        .where(eq(coveredPeriods.manualPaymentId, installment.id));
    const receipt = await db
        .select()
        .from(receipts)
        .where(eq(receipts.manualPaymentId, installment.id));
    return { installment, covered, receipt };
}

/** The expiry job over this agreement's payer only, at the instant its grace ends. */
function expiryOf(s: Awaited<ReturnType<typeof inGrace>>) {
    const find = manualPaymentModel.findManualGracesDue.bind(manualPaymentModel);
    vi.spyOn(manualPaymentModel, 'findManualGracesDue').mockImplementation(async (query) =>
        (await find({ ...query, limit: 10_000 })).filter((row) => row.userId === s.f.userId)
    );
    return () =>
        expireManualGraces(
            { pageSize: 1000 },
            {
                clock: { now: () => MANUAL_SUSPENDS },
                beforeCancelNotice: outboxBeforeCancelNotice()
            }
        );
}

describe('concurrent acts over one installment (real transactions)', () => {
    it('a registration that arrives before the expiry job leaves it nothing to do', async () => {
        const s = await inGrace();
        const expire = expiryOf(s);

        const [registered, job] = await race(s, () => s.register(MANUAL_SUSPENDS), expire);

        expect(registered).toMatchObject({ status: 'fulfilled', value: { effect: 'S5' } });
        expect(job).toMatchObject({
            status: 'fulfilled',
            value: { suspended: 0, skipped: 1, errors: 0 }
        });
        await expectPaid(s);
        const rows = await moneyRows(s);
        expect([rows.installment.status, rows.covered.length, rows.receipt.length]).toEqual([
            'REGISTERED',
            1,
            1
        ]);
    });

    it('an expiry job that arrives first leaves the registration refused', async () => {
        const s = await inGrace();
        const expire = expiryOf(s);

        const [job, registered] = await race(s, expire, () => s.register(MANUAL_SUSPENDS));

        expect(job).toMatchObject({
            status: 'fulfilled',
            value: { suspended: 1, skipped: 0, errors: 0 }
        });
        expect(registered).toMatchObject({
            status: 'rejected',
            reason: { reason: 'MANUAL_PAYMENT_NOT_AWAITING' }
        });
        const state = await agreementState(s.f);
        expect([state.payer, ...state.children].map((row) => row.status)).toEqual(
            Array(4).fill('SUSPENDED')
        );
        const rows = await moneyRows(s);
        expect([rows.installment.status, rows.covered.length, rows.receipt.length]).toEqual([
            'DECLARED_UNPAID',
            0,
            0
        ]);
    });

    it('two registrations of the same installment record one payment', async () => {
        const s = await inGrace();
        const at = new Date('2027-02-02T15:00:00.000Z');

        const [first, second] = await race(
            s,
            () => s.register(at),
            () => s.register(at)
        );

        expect(first).toMatchObject({ status: 'fulfilled', value: { effect: 'S5' } });
        expect(second).toMatchObject({
            status: 'rejected',
            reason: { reason: 'MANUAL_PAYMENT_NOT_AWAITING' }
        });
        await expectPaid(s);
        const rows = await moneyRows(s);
        expect([rows.installment.status, rows.covered.length, rows.receipt.length]).toEqual([
            'REGISTERED',
            1,
            1
        ]);
    });
});
