// HOS-3394 (A4b.4): the clock opens the later installments of a MANUAL agreement on its payer,
// never on a child, with the ten payable days of the agreement calendar.
import {
    agreements,
    agreementVersions,
    asc,
    emailOutbox,
    eq,
    inArray,
    manualPaymentModel,
    manualPayments,
    subscriptions,
    userRole,
    users
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { SinkFact } from '../../../src/services/billing/facts/billing-fact-sink.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { openDueManualInstallments } from '../../../src/services/billing/subscription/open-manual-installment.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { threeLines } from './support/agreement-lifecycle-fixtures.js';

/** 00:00 of February 1 in Argentina. */
const DUE = new Date('2027-02-01T03:00:00.000Z');
/** A late run, on the 4th: the ten payable days count from it. */
const RUN = new Date('2027-02-04T12:00:00.000Z');
const SUSPENDS = new Date('2027-02-14T03:00:00.000Z');
const customers: string[] = [];

afterEach(async () => {
    vi.restoreAllMocks();
    const ids = customers.splice(0);
    if (ids.length === 0) return;
    await getServiceTestDb()
        .update(subscriptions)
        .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null })
        .where(inArray(subscriptions.userId, ids));
});
afterAll(closeServiceTestPool);

/** An ACTIVE MANUAL agreement whose next installment is due. */
async function activeAgreement() {
    const db = getServiceTestDb();
    const f = await db.transaction((tx) =>
        seedAgreement({ tx, paymentMethod: 'MANUAL', amountMinor: 9_000, lines: threeLines })
    );
    customers.push(f.userId);
    await db
        .update(subscriptions)
        .set({ nextChargeAt: DUE })
        .where(eq(subscriptions.id, f.payerId));
    const staffId = crypto.randomUUID();
    await db.insert(users).values({ id: staffId, slug: staffId, email: `${staffId}@example.test` });
    await db.insert(userRole).values({ userId: staffId, role: 'SUPER_ADMIN' });
    vi.spyOn(creditedPaymentsFromLedger, 'hasCreditedPayment').mockResolvedValue(true);
    return { ...f, staffId };
}

/** Runs the clock over this file's rows only: other files leave due rows in the database. */
async function run() {
    const find = manualPaymentModel.findDueManualSubscriptions.bind(manualPaymentModel);
    const spy = vi
        .spyOn(manualPaymentModel, 'findDueManualSubscriptions')
        .mockImplementation(async (query) =>
            (await find({ ...query, limit: 10_000 })).filter(
                (row) => row.userId !== null && customers.includes(row.userId)
            )
        );
    const facts: SinkFact[] = [];
    // No plan policy: an agreement payer has no plan to read.
    const summary = await openDueManualInstallments(
        { pageSize: 1000 },
        { clock: { now: () => RUN }, billingFacts: { emit: (fact) => void facts.push(fact) } }
    );
    spy.mockRestore();
    return { summary, facts };
}

const rows = (ids: readonly string[]) =>
    getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(inArray(subscriptions.id, [...ids]))
        .orderBy(asc(subscriptions.id));
const installments = (ids: readonly string[]) =>
    getServiceTestDb()
        .select()
        .from(manualPayments)
        .where(inArray(manualPayments.subscriptionId, [...ids]));
const mails = (userId: string) =>
    getServiceTestDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId));

describe('the installment clock of a MANUAL agreement', () => {
    it('opens one installment on the payer and takes payer and children into grace', async () => {
        const f = await activeAgreement();

        const { summary, facts } = await run();

        expect(summary).toMatchObject({ opened: 1, errors: 0 });
        const [installment, ...more] = await installments([f.payerId, ...f.childIds]);
        expect(more).toEqual([]);
        expect(installment).toMatchObject({
            subscriptionId: f.payerId,
            periodStart: DUE,
            status: 'AWAITING'
        });
        const all = await rows([f.payerId, ...f.childIds]);
        expect(all.map((row) => row.status)).toEqual(all.map(() => 'GRACE_PERIOD'));
        expect(all.map((row) => row.graceEndsAt)).toEqual(all.map(() => SUSPENDS));

        const [staffMail] = (await mails(f.staffId)).filter(
            (mail) =>
                (mail.payload as { manualPaymentId?: string }).manualPaymentId === installment?.id
        );
        expect(staffMail?.payload).toMatchObject({ lastPayableDay: '2027-02-13' });
        expect(staffMail?.payload).not.toHaveProperty('vertical');
        const [customerMail, ...otherMails] = await mails(f.userId);
        expect(otherMails).toEqual([]);
        expect(customerMail?.payload).toMatchObject({
            lastPayableDay: '2027-02-13',
            amountMinor: 9_000,
            firstInstallment: false
        });
        expect(facts).toEqual([
            expect.objectContaining({
                kind: 'GRACE_STARTED',
                subscriptionClass: 'ACUERDO',
                subscriptionId: f.payerId,
                graceEndsAt: SUSPENDS,
                daysOfGrace: 10,
                lineCount: 3
            })
        ]);
    });

    it('gives a child no installment of its own, even with a due date on it', async () => {
        const f = await activeAgreement();
        await getServiceTestDb()
            .update(subscriptions)
            .set({ nextChargeAt: DUE })
            .where(inArray(subscriptions.id, f.childIds));

        const due = await manualPaymentModel.findDueManualSubscriptions({ now: RUN, limit: 1000 });
        await run();

        expect(due.map((row) => row.id)).toContain(f.payerId);
        expect(due.filter((row) => f.childIds.includes(row.id))).toEqual([]);
        expect(await installments(f.childIds)).toEqual([]);
    });

    it('opens nothing twice', async () => {
        const f = await activeAgreement();
        await run();
        await run();
        expect(await installments([f.payerId])).toHaveLength(1);
        expect(await mails(f.userId)).toHaveLength(1);
    });

    it('a failed customer mail undoes the installment and the grace', async () => {
        const f = await activeAgreement();
        await getServiceTestDb()
            .update(agreementVersions)
            .set({ status: 'ENDED', closedAt: new Date('2026-12-27T00:00:00.000Z') })
            .where(eq(agreementVersions.id, f.versionId));

        const { summary, facts } = await run();

        expect(summary.errors).toBe(1);
        expect(facts).toEqual([]);
        expect(await installments([f.payerId])).toEqual([]);
        expect((await rows([f.payerId]))[0]?.status).toBe('ACTIVE');
        const [agreement] = await getServiceTestDb()
            .select()
            .from(agreements)
            .where(eq(agreements.id, f.agreementId));
        expect(agreement?.status).toBe('ACTIVE');
    });
});
