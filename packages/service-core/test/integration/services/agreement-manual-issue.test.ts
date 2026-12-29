// HOS-3394 (A4b.4: AC-12.4, AC-12.5, AC-12.6): a MANUAL offer issues its payer, children, first
// installment and mails in the offer's transaction, and the payer's later installments open.
import {
    agreementModel,
    agreements,
    agreementVersions,
    asc,
    billingOptions,
    emailOutbox,
    emailOutboxModel,
    eq,
    idempotencyKeys,
    inArray,
    manualPayments,
    plans,
    planVersions,
    providerLinks,
    sql,
    subscriptions,
    userRole,
    users
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { issueManualAgreementPayer } from '../../../src/services/billing/agreement/issue-manual-agreement-payer.js';
import { getCurrentBillingDeadlines } from '../../../src/services/billing/deadlines/billing-deadlines.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    holdTransaction as hold,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

const NOW = new Date('2026-12-20T15:00:00.000Z');
const DAY_MS = 86_400_000;
const AMOUNT = 9_000;
const VERTICALS = ['venue', 'accommodation', 'partner'] as const;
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

async function createUser(superAdmin = false) {
    const id = crypto.randomUUID();
    const email = `manual-issue-${id}@example.test`;
    await getServiceTestDb().insert(users).values({ id, slug: id, email });
    if (superAdmin)
        await getServiceTestDb().insert(userRole).values({ userId: id, role: 'SUPER_ADMIN' });
    return { id, email };
}

/** A customer and the lines of an offer that is not stored yet. */
async function draft(paymentMethod: 'CARD' | 'MANUAL' = 'MANUAL') {
    const customer = await createUser();
    customers.push(customer.id);
    const staff = await createUser(true);
    const lines = await getServiceTestDb().transaction(async (tx) => {
        const seeded: { vertical: (typeof VERTICALS)[number]; planVersionId: string }[] = [];
        for (const vertical of VERTICALS)
            seeded.push({
                vertical,
                planVersionId: await seedPrivatePlanVersion(tx, { vertical })
            });
        return seeded;
    });
    const terms = {
        paymentMethod,
        cycle: 'monthly' as const,
        amountMinor: AMOUNT,
        graceDays: paymentMethod === 'CARD' ? 5 : null,
        lines,
        items: []
    };
    const offer = (
        tx: Parameters<Parameters<ReturnType<typeof getServiceTestDb>['transaction']>[0]>[0]
    ) =>
        agreementModel.insertOffer({
            tx,
            customerUserId: customer.id,
            tradeName: 'Costa Group',
            internalNotes: null,
            createdBy: staff.id,
            now: NOW,
            terms: terms as Parameters<typeof agreementModel.insertOffer>[0]['terms']
        });
    return { customer, staff, lines, offer };
}
type Draft = Awaited<ReturnType<typeof draft>>;

const issueArgs = (d: Draft, ids: { agreementId: string; versionId: string }) => ({
    agreement: { id: ids.agreementId, customerUserId: d.customer.id },
    version: { id: ids.versionId },
    lines: d.lines,
    now: NOW
});

/** The offer act as A4b.5 runs it: agreement, version and payer in one transaction. */
const offerAndIssue = (d: Draft) =>
    getServiceTestDb().transaction(async (tx) => {
        const ids = await d.offer(tx);
        const issued = await issueManualAgreementPayer({ tx, ...issueArgs(d, ids) });
        return { ...ids, ...issued };
    });

async function committedOffer(d: Draft) {
    return getServiceTestDb().transaction(d.offer);
}

const rowsOf = (d: Draft) =>
    getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, d.customer.id))
        .orderBy(asc(subscriptions.class), asc(subscriptions.vertical));
const mailsTo = (ids: string[]) =>
    getServiceTestDb().select().from(emailOutbox).where(inArray(emailOutbox.recipientUserId, ids));

async function expectNothingStored(d: Draft) {
    expect(await rowsOf(d)).toEqual([]);
    expect(
        await getServiceTestDb()
            .select()
            .from(agreements)
            .where(eq(agreements.customerUserId, d.customer.id))
    ).toEqual([]);
    expect(await mailsTo([d.customer.id, d.staff.id])).toEqual([]);
}

describe('AC-12.4 what a MANUAL offer issues', () => {
    it('writes the payer, the children, one installment and the two mails', async () => {
        const d = await draft();
        const manualDays = (await getCurrentBillingDeadlines()).values['10'].manualDays;
        const windowEndsAt = new Date(NOW.getTime() + manualDays * DAY_MS);

        const issued = await offerAndIssue(d);

        const rows = await rowsOf(d);
        const payer = rows.find((row) => row.class === 'ACUERDO');
        const children = rows.filter((row) => row.class === 'PRINCIPAL');
        expect(rows).toHaveLength(4);
        expect(payer).toMatchObject({
            id: issued.payerSubscriptionId,
            paymentMethod: 'MANUAL',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: issued.versionId,
            vertical: null,
            planVersionId: null,
            billingOptionId: null,
            declaredPayerEmail: null,
            payerSubscriptionId: null,
            authorizationWindowEndsAt: windowEndsAt
        });
        expect(payer?.authorizationWindowDeadlineVersion).toEqual(expect.any(Number));
        expect(
            children.map((c) => ({
                vertical: c.vertical,
                planVersionId: c.planVersionId,
                status: c.status,
                paymentMethod: c.paymentMethod,
                payerSubscriptionId: c.payerSubscriptionId,
                window: c.authorizationWindowEndsAt
            }))
        ).toEqual(
            expect.arrayContaining(
                d.lines.map((line) => ({
                    ...line,
                    status: 'PENDING_AUTHORIZATION',
                    paymentMethod: 'AGREEMENT',
                    payerSubscriptionId: payer?.id,
                    window: null
                }))
            )
        );
        const installments = await getServiceTestDb()
            .select()
            .from(manualPayments)
            .where(
                inArray(
                    manualPayments.subscriptionId,
                    rows.map((row) => row.id)
                )
            );
        expect(installments).toHaveLength(1);
        expect(installments[0]).toMatchObject({
            id: issued.manualPaymentId,
            subscriptionId: payer?.id,
            status: 'AWAITING',
            periodStart: NOW
        });

        const [staffMail, ...moreStaff] = await mailsTo([d.staff.id]);
        expect(moreStaff).toEqual([]);
        expect(staffMail?.template).toBe('billing.manual-installment-unpaid');
        const [customerMail, ...moreCustomer] = await mailsTo([d.customer.id]);
        expect(moreCustomer).toEqual([]);
        expect(customerMail?.template).toBe('billing.manual-installment-opened');
        expect(customerMail?.payload).toMatchObject({
            firstInstallment: true,
            amountMinor: AMOUNT,
            currency: 'ARS'
        });
        const lastPayableDay = (customerMail?.payload as { lastPayableDay: string }).lastPayableDay;
        expect(staffMail?.payload).toMatchObject({ lastPayableDay, firstInstallment: true });

        const ids = rows.map((row) => row.id);
        expect(
            await getServiceTestDb()
                .select()
                .from(providerLinks)
                .where(inArray(providerLinks.subscriptionId, ids))
        ).toEqual([]);
        expect(
            await getServiceTestDb()
                .select()
                .from(idempotencyKeys)
                .where(inArray(idempotencyKeys.subjectId, ids))
        ).toEqual([]);
    });
});

describe('AC-12.5 a failed insert leaves nothing', () => {
    it.each([
        ['the payer', 'subscription', "NEW.class = 'ACUERDO'"],
        ['a child', 'subscription', "NEW.vertical = 'partner'"],
        ['the installment', 'manual_payment', 'true'],
        ['the staff mail', 'email_outbox', "NEW.template = 'billing.manual-installment-unpaid'"],
        ['the customer mail', 'email_outbox', "NEW.template = 'billing.manual-installment-opened'"]
    ])('when %s fails', async (_name, table, when) => {
        const d = await draft();
        const db = getServiceTestDb();
        await db.execute(
            sql.raw(
                `create or replace function hos3394_fail() returns trigger language plpgsql as $$ begin raise exception 'injected'; end $$`
            )
        );
        await db.execute(
            sql.raw(
                `create trigger hos3394_fail before insert on ${table} for each row when (${when}) execute function hos3394_fail()`
            )
        );
        try {
            const failure = await offerAndIssue(d).then(
                () => null,
                (error: unknown) => error as Error
            );
            expect(failure).toMatchObject({ reason: 'AGREEMENT_ISSUE_WRITE_FAILED' });
            // No bound parameter travels with the error.
            expect(JSON.stringify([failure?.message, failure])).not.toContain(d.customer.email);
            expect(JSON.stringify([failure?.message, failure])).not.toContain(d.customer.id);
        } finally {
            await db.execute(sql.raw(`drop trigger hos3394_fail on ${table}`));
        }
        await expectNothingStored(d);
    });

    it('a unique violation of another index is not told as a live subscription', async () => {
        const d = await draft();
        const db = getServiceTestDb();
        await db.execute(
            sql.raw(
                `create or replace function hos3394_clash() returns trigger language plpgsql as $$ begin raise unique_violation using constraint = 'uq_some_other_index'; end $$`
            )
        );
        await db.execute(
            sql.raw(
                'create trigger hos3394_clash before insert on manual_payment for each row execute function hos3394_clash()'
            )
        );
        try {
            await expect(offerAndIssue(d)).rejects.toMatchObject({
                code: 'INTERNAL_ERROR',
                reason: 'AGREEMENT_ISSUE_WRITE_FAILED'
            });
        } finally {
            await db.execute(sql.raw('drop trigger hos3394_clash on manual_payment'));
        }
        await expectNothingStored(d);
    });

    it('a caller that swallows a failed mail keeps no payer, installment or staff mail', async () => {
        const d = await draft();
        const enqueue = emailOutboxModel.enqueue.bind(emailOutboxModel);
        vi.spyOn(emailOutboxModel, 'enqueue').mockImplementation(async (mail, tx) => {
            if (mail.template === 'billing.manual-installment-opened')
                throw new Error('mail failed');
            return enqueue(mail, tx);
        });
        await getServiceTestDb().transaction(async (tx) => {
            const created = await d.offer(tx);
            await expect(
                issueManualAgreementPayer({ tx, ...issueArgs(d, created) })
            ).rejects.toThrow('mail failed');
        });
        expect(await rowsOf(d)).toEqual([]);
        expect(await mailsTo([d.customer.id, d.staff.id])).toEqual([]);
    });

    it('a caller that swallows the refusal still keeps no payer row or mail', async () => {
        const d = await draft();
        await seedLiveSubscription(d, 'partner');
        const ids = await getServiceTestDb().transaction(async (tx) => {
            const created = await d.offer(tx);
            await issueManualAgreementPayer({ tx, ...issueArgs(d, created) }).catch(() => null);
            return created;
        });
        expect(ids.agreementId).toEqual(expect.any(String));
        expect((await rowsOf(d)).map((row) => row.class)).toEqual(['PRINCIPAL']);
        expect(await mailsTo([d.customer.id, d.staff.id])).toEqual([]);
    });
});

/** A common purchase of the customer in one vertical. */
async function seedLiveSubscription(
    d: Draft,
    vertical: (typeof VERTICALS)[number],
    executor = getServiceTestDb()
) {
    // A common purchase anchors a public plan version, never a private one.
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await getServiceTestDb()
        .insert(plans)
        .values({ id: planId, vertical, slug: planId, name: 'Public plan' });
    await getServiceTestDb().insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        rank: nextPlanVersionRank(),
        current: true,
        sellable: true,
        trialDays: 0,
        allowsPause: false
    });
    const billingOptionId = crypto.randomUUID();
    await getServiceTestDb().insert(billingOptions).values({
        id: billingOptionId,
        planVersionId,
        cycle: 'monthly',
        amount: 1,
        currency: 'ARS'
    });
    await executor.insert(subscriptions).values({
        billingOptionId,
        userId: d.customer.id,
        vertical,
        planVersionId,
        class: 'PRINCIPAL',
        paymentMethod: 'CARD',
        status: 'PENDING_AUTHORIZATION'
    });
}

const taken = { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION' };

describe('AC-12.6 a committed vertical', () => {
    it('answers 409 and writes nothing', async () => {
        const d = await draft();
        await seedLiveSubscription(d, 'partner');
        await expect(offerAndIssue(d)).rejects.toMatchObject(taken);
        expect(await rowsOf(d)).toHaveLength(1);
        expect(await mailsTo([d.customer.id, d.staff.id])).toEqual([]);
    });

    it('a purchase that commits while the offer runs wins: never two live rows', async () => {
        const d = await draft();
        const purchase = hold((tx) => seedLiveSubscription(d, 'venue', tx));
        await purchase.ready;
        const offer = offerAndIssue(d);
        const outcome = expect(offer).rejects.toMatchObject(taken);
        await waitForLockWaiters(1);
        await purchase.release();
        await outcome;
        expect(await rowsOf(d)).toHaveLength(1);
    });

    it('a purchase that arrives after the offer is refused by the same index', async () => {
        const d = await draft();
        await offerAndIssue(d);
        await expect(seedLiveSubscription(d, 'venue')).rejects.toBeDefined();
        expect((await rowsOf(d)).filter((row) => row.vertical === 'venue')).toHaveLength(1);
    });
});

describe('locks and preconditions', () => {
    it('takes the customer lock itself when the caller did not', async () => {
        const d = await draft();
        const ids = await committedOffer(d);
        const other = hold((tx) =>
            tx.execute(sql`select id from users where id = ${d.customer.id} for no key update`)
        );
        await other.ready;
        const issuing = getServiceTestDb().transaction((tx) =>
            issueManualAgreementPayer({ tx, ...issueArgs(d, ids) })
        );
        await waitForLockWaiters(1);
        expect(await rowsOf(d)).toEqual([]);
        await other.release();
        await issuing;
        expect(await rowsOf(d)).toHaveLength(4);
    });

    it('takes the agreement lock itself when the caller did not', async () => {
        const d = await draft();
        const ids = await committedOffer(d);
        const other = hold((tx) =>
            tx.execute(sql`select id from agreement where id = ${ids.agreementId} for update`)
        );
        await other.ready;
        const issuing = getServiceTestDb().transaction((tx) =>
            issueManualAgreementPayer({ tx, ...issueArgs(d, ids) })
        );
        await waitForLockWaiters(1);
        expect(await rowsOf(d)).toEqual([]);
        await other.release();
        await issuing;
        expect(await rowsOf(d)).toHaveLength(4);
    });

    it('two issues at once leave one payer, one installment and one mail each', async () => {
        const d = await draft();
        const ids = await committedOffer(d);
        const other = hold((tx) =>
            tx.execute(sql`select id from users where id = ${d.customer.id} for no key update`)
        );
        await other.ready;
        const run = () =>
            getServiceTestDb().transaction((tx) =>
                issueManualAgreementPayer({ tx, ...issueArgs(d, ids) })
            );
        const both = Promise.allSettled([run(), run()]);
        await waitForLockWaiters(2);
        await other.release();
        const results = await both;
        expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        const rejected = results.find((r) => r.status === 'rejected');
        expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
        });
        expect((await rowsOf(d)).filter((row) => row.class === 'ACUERDO')).toHaveLength(1);
        expect(await mailsTo([d.customer.id])).toHaveLength(1);
    });

    it.each([
        ['another set of lines', (d: Draft) => ({ lines: d.lines.slice(1) })],
        [
            'as many lines with another plan version',
            (d: Draft) => ({
                lines: d.lines.map((line, index) =>
                    index === 0 ? { ...line, planVersionId: crypto.randomUUID() } : line
                )
            })
        ],
        ['another customer', () => ({})]
    ])('refuses %s', async (name, override) => {
        const d = await draft();
        const ids = await committedOffer(d);
        const args = issueArgs(d, ids);
        const changed = override(d) as Partial<typeof args>;
        if (name === 'another customer')
            changed.agreement = { id: ids.agreementId, customerUserId: d.staff.id };
        await expect(
            getServiceTestDb().transaction((tx) =>
                issueManualAgreementPayer({ tx, ...args, ...changed })
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_ISSUE_PRECONDITION' });
        expect(await rowsOf(d)).toEqual([]);
    });

    it.each([
        'a CARD version',
        'a withdrawn version',
        'an ended agreement'
    ] as const)('refuses %s', async (what) => {
        const d = await draft(what === 'a CARD version' ? 'CARD' : 'MANUAL');
        const ids = await committedOffer(d);
        const db = getServiceTestDb();
        if (what === 'a withdrawn version')
            await db
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: NOW })
                .where(eq(agreementVersions.id, ids.versionId));
        if (what === 'an ended agreement')
            await db
                .update(agreements)
                .set({ status: 'WITHDRAWN', endedAt: NOW, endReason: 'WITHDRAWN' })
                .where(eq(agreements.id, ids.agreementId));
        await expect(
            db.transaction((tx) => issueManualAgreementPayer({ tx, ...issueArgs(d, ids) }))
        ).rejects.toMatchObject({ reason: 'AGREEMENT_ISSUE_PRECONDITION' });
        expect(await rowsOf(d)).toEqual([]);
    });
});
