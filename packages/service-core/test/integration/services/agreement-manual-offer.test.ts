/**
 * HOS-3393 (A4b.5): staff offers a MANUAL agreement and the offer leaves the first installment
 * open (AC-12.3, 12.4, 12.6, 12.7, 12.8, AC-1.4, 1.8, 1.10).
 */
import {
    billingDeadlineVersions,
    eq,
    manualPayments,
    platformSettings,
    sql,
    subscriptions,
    userRole,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import {
    type AgreementCreateRequest,
    type BillingDeadlineValues,
    VerticalEnum as V
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { previewAgreementOffer } from '../../../src/services/billing/agreement/preview-agreement-offer.service.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { offerRequest, seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import {
    cleanOffers,
    createCustomerAccount,
    lineOf,
    offer,
    people,
    trackCustomer,
    written
} from './support/agreement-offer-harness.js';
import { seedCoveragePlanVersion, seedCoverageSubscription } from './support/coverage-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

const deadlines = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;

beforeAll(async () => {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterEach(cleanOffers);
afterAll(closeServiceTestPool);

const manual = (input: Parameters<typeof offerRequest>[0]): AgreementCreateRequest =>
    offerRequest({ paymentMethod: 'MANUAL', graceDays: null, ...input });

const rowsOf = (userId: string) =>
    getServiceTestDb().select().from(subscriptions).where(eq(subscriptions.userId, userId));
const mailsAbout = async (userId: string) => {
    const rows = await getServiceTestDb().execute(
        sql`SELECT template, recipient_user_id, payload FROM email_outbox
            WHERE recipient_user_id = ${userId}`
    );
    return rows.rows as { template: string; payload: Record<string, unknown> }[];
};
const installmentsOf = async (userId: string) =>
    getServiceTestDb()
        .select({ status: manualPayments.status, subscriptionId: manualPayments.subscriptionId })
        .from(manualPayments)
        .innerJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
        .where(eq(subscriptions.userId, userId));

/** Seeds an `ACTIVE` agreement of a customer over a venue, with its payer in that state. */
async function previousAgreement(userId: string, state: 'ACTIVE' | 'CANCEL_SCHEDULED') {
    return getServiceTestDb().transaction((tx) => seedAgreement({ tx, userId, state }));
}

/** The reason the offer refuses with, and the problems its preview lists. */
async function both(
    actor: Awaited<ReturnType<typeof people>>['actor'],
    request: AgreementCreateRequest
) {
    const before = await counts();
    const preview = await previewAgreementOffer({
        customer: request.customer,
        terms: {
            paymentMethod: request.paymentMethod,
            cycle: request.cycle,
            amountMinor: request.amountMinor,
            graceDays: request.graceDays,
            lines: request.lines,
            items: request.items
        },
        now: agreementFixtureNow
    });
    expect(await counts()).toEqual(before);
    const refusal = (await offer(actor, request).then(
        () => {
            throw new Error('The offer was accepted');
        },
        (error: unknown) => error
    )) as { code: string; reason: string; details: unknown };
    expect(await counts()).toEqual(before);
    return { refusal, preview };
}

/** Rows of every table the offer writes. */
async function counts() {
    const result = await getServiceTestDb().execute(
        sql`SELECT (SELECT count(*) FROM agreement) AS agreements,
                (SELECT count(*) FROM agreement_version) AS versions,
                (SELECT count(*) FROM subscription) AS subscriptions,
                (SELECT count(*) FROM manual_payment) AS installments,
                (SELECT count(*) FROM email_outbox) AS mails`
    );
    return result.rows[0];
}

describe('AC-12.4 the offer of a MANUAL agreement', () => {
    it('writes agreement, payer, three children, one installment and the two mails', async () => {
        const { userId, actor } = await people();
        const lines = [await lineOf(V.VENUE), await lineOf(V.EXPERIENCE), await lineOf(V.PARTNER)];
        // Staff notices go to the super admins.
        await getServiceTestDb().insert(userRole).values({ userId: actor.id, role: 'SUPER_ADMIN' });
        const provider = new FakePaymentProvider({ clock: { now: () => agreementFixtureNow } });
        const calls = (['authorize', 'cancel', 'readAuthorization'] as const).map((method) =>
            vi.spyOn(provider, method)
        );

        const result = await offer(actor, manual({ userId, lines }), undefined, { provider });

        const stored = await written(userId);
        expect(stored.agreements.map(({ id, status }) => [id, status])).toEqual([
            [result.agreementId, 'OFFERED']
        ]);
        expect(stored.versions.map((v) => [v.status, v.paymentMethod, v.graceDays])).toEqual([
            ['OFFERED', 'MANUAL', null]
        ]);
        const rows = await rowsOf(userId);
        expect(rows.map((row) => [row.class, row.paymentMethod, row.status]).sort()).toEqual([
            ['ACUERDO', 'MANUAL', 'PENDING_AUTHORIZATION'],
            ...Array.from({ length: 3 }, () => ['PRINCIPAL', 'AGREEMENT', 'PENDING_AUTHORIZATION'])
        ]);
        const payer = rows.find((row) => row.class === 'ACUERDO');
        expect(await installmentsOf(userId)).toEqual([
            { status: 'AWAITING', subscriptionId: payer?.id }
        ]);
        expect(await mailsAbout(userId)).toHaveLength(1);
        expect(await mailsAbout(actor.id)).toHaveLength(1);
        for (const call of calls) expect(call).not.toHaveBeenCalled();
    });

    it('creates the account of a new customer in the same act, with one mail to it', async () => {
        const { actor } = await people();
        const email = `manual-new-${crypto.randomUUID()}@example.test`;
        createCustomerAccount.mockImplementation(async ({ tx, operatorId }) => {
            const [row] = await tx
                .insert(users)
                .values({ email, provisionedById: operatorId, provisionedAt: agreementFixtureNow })
                .returning({ id: users.id });
            trackCustomer(row.id);
            return { userId: row.id };
        });

        await offer(
            actor,
            manual({
                userId: actor.id,
                customer: { kind: 'NEW', email, name: 'New Customer', customerAsked: true },
                lines: [await lineOf(V.VENUE)]
            })
        );

        const [account] = await getServiceTestDb()
            .select()
            .from(users)
            .where(eq(users.email, email));
        const userId = account?.id ?? '';
        expect((await rowsOf(userId)).map((row) => row.class).sort()).toEqual([
            'ACUERDO',
            'PRINCIPAL'
        ]);
        const mails = await mailsAbout(userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ accountUnclaimed: true });
    });

    it('a failure after the account and payer leaves neither account nor mail', async () => {
        const { actor } = await people();
        const email = `manual-fail-${crypto.randomUUID()}@example.test`;
        createCustomerAccount.mockImplementation(async ({ tx }) => {
            const [row] = await tx.insert(users).values({ email }).returning({ id: users.id });
            return { userId: row.id };
        });
        const request = manual({
            userId: actor.id,
            customer: { kind: 'NEW', email, name: 'New Customer', customerAsked: true },
            lines: [await lineOf(V.VENUE)]
        });
        const before = await counts();
        const db = getServiceTestDb();
        await db.execute(sql`CREATE FUNCTION hos3393_fail() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mail rejected'; END $$`);
        await db.execute(sql`CREATE TRIGGER hos3393_fail BEFORE INSERT ON email_outbox
            FOR EACH ROW EXECUTE FUNCTION hos3393_fail()`);

        try {
            await expect(offer(actor, request)).rejects.toThrow();
        } finally {
            await db.execute(sql`DROP TRIGGER hos3393_fail ON email_outbox`);
            await db.execute(sql`DROP FUNCTION hos3393_fail()`);
        }

        expect(await db.select().from(users).where(eq(users.email, email))).toEqual([]);
        expect(await counts()).toEqual(before);
    });
});

describe('AC-12.6 and AC-1.4 what refuses, the same in the preview', () => {
    it('a live subscription of a line vertical', async () => {
        const { userId, actor } = await people();
        const db = getServiceTestDb();
        const plan = await seedCoveragePlanVersion(db, V.VENUE);
        await seedCoverageSubscription(db, {
            userId,
            vertical: V.VENUE,
            planVersionId: plan.planVersionId,
            billingOptionId: plan.billingOptionId,
            status: 'ACTIVE'
        });

        const { refusal, preview } = await both(
            actor,
            manual({ userId, lines: [await lineOf(V.VENUE)] })
        );

        expect(refusal.reason).toBe('AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION');
        expect(preview.problems.map(({ code }) => code)).toEqual([refusal.reason]);
    });

    it('a permanent grant of a line vertical', async () => {
        const { userId, actor } = await people();
        await seedPermanentGrant(getServiceTestDb(), {
            beneficiaryUserId: userId,
            grantedBy: actor.id,
            anchors: [{ vertical: V.VENUE }]
        });

        const { refusal, preview } = await both(
            actor,
            manual({ userId, lines: [await lineOf(V.VENUE)] })
        );

        expect(refusal.reason).toBe('AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT');
        expect(preview.problems[0]?.code).toBe(refusal.reason);
    });

    it.each([
        ['CANCEL_SCHEDULED', 'AGREEMENT_PREVIOUS_NOT_ENDED', 'previousAgreementId'],
        ['ACTIVE', 'AGREEMENT_ALREADY_LIVE', 'existingAgreementId']
    ] as const)('a previous ACTIVE agreement with its payer %s, over other verticals', async (state, reason, key) => {
        const { userId, actor } = await people();
        const previous = await previousAgreement(userId, state);

        const { refusal, preview } = await both(
            actor,
            manual({ userId, lines: [await lineOf(V.EXPERIENCE)] })
        );

        expect(refusal).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason,
            details: { [key]: previous.agreementId }
        });
        expect(preview.problems).toEqual([
            { code: reason, vertical: null, params: { [key]: previous.agreementId } }
        ]);
    });

    it('names the previous agreement before the vertical it shares with it', async () => {
        const { userId, actor } = await people();
        await previousAgreement(userId, 'CANCEL_SCHEDULED');

        const { refusal, preview } = await both(
            actor,
            manual({ userId, lines: [await lineOf(V.VENUE)] })
        );

        expect(refusal.reason).toBe('AGREEMENT_PREVIOUS_NOT_ENDED');
        expect(preview.problems[0]?.code).toBe(refusal.reason);
    });

    it('a CARD offer over an ending agreement is still accepted (D14)', async () => {
        const { userId, actor } = await people();
        await previousAgreement(userId, 'CANCEL_SCHEDULED');

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).resolves.toHaveProperty('agreementId');
    });

    it('an agreement waiting to be accepted', async () => {
        const { userId, actor } = await people();
        const first = await offer(actor, manual({ userId, lines: [await lineOf(V.VENUE)] }));

        const { refusal, preview } = await both(
            actor,
            manual({ userId, lines: [await lineOf(V.EXPERIENCE)] })
        );

        expect(refusal).toMatchObject({
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: first.agreementId }
        });
        expect(preview.problems[0]).toMatchObject({
            code: refusal.reason,
            params: { existingAgreementId: first.agreementId }
        });
    });

    it('a live subscription ahead of a permanent grant', async () => {
        const { userId, actor } = await people();
        const db = getServiceTestDb();
        await seedPermanentGrant(db, {
            beneficiaryUserId: userId,
            grantedBy: actor.id,
            anchors: [{ vertical: V.EXPERIENCE }]
        });
        const plan = await seedCoveragePlanVersion(db, V.VENUE);
        await seedCoverageSubscription(db, {
            userId,
            vertical: V.VENUE,
            planVersionId: plan.planVersionId,
            billingOptionId: plan.billingOptionId,
            status: 'ACTIVE'
        });

        const { refusal, preview } = await both(
            actor,
            manual({ userId, lines: [await lineOf(V.EXPERIENCE), await lineOf(V.VENUE)] })
        );

        expect(refusal.reason).toBe('AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION');
        expect(preview.problems.map(({ code }) => code)).toEqual([
            refusal.reason,
            'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
        ]);
    });

    it('a new customer whose email has an account in another case, ahead of a bad term', async () => {
        const { userId, actor } = await people();
        const email = `taken-${crypto.randomUUID()}@example.test`;
        await getServiceTestDb()
            .update(users)
            .set({ email: email.replace('taken', 'Taken') })
            .where(eq(users.id, userId));
        // What the real adapter answers for a taken email.
        createCustomerAccount.mockResolvedValue({ conflict: 'ACCOUNT_EXISTS', userId });

        const { refusal, preview } = await both(
            actor,
            manual({
                userId: actor.id,
                customer: { kind: 'NEW', email, name: 'New Customer', customerAsked: true },
                amountMinor: 0,
                lines: [await lineOf(V.VENUE)]
            })
        );

        expect(refusal).toMatchObject({
            reason: 'AGREEMENT_CUSTOMER_EXISTS',
            details: { userId }
        });
        expect(preview.problems.map(({ code }) => code)).toEqual([
            refusal.reason,
            'AGREEMENT_AMOUNT_OUT_OF_RANGE'
        ]);
        expect(preview.problems[0]?.params).toEqual({ userId });
    });

    it('a banned customer, ahead of anything else wrong', async () => {
        const { userId, actor } = await people();
        await previousAgreement(userId, 'ACTIVE');
        await getServiceTestDb().update(users).set({ banned: true }).where(eq(users.id, userId));

        const { refusal, preview } = await both(
            actor,
            manual({ userId, amountMinor: 0, lines: [await lineOf(V.EXPERIENCE)] })
        );

        expect(refusal.reason).toBe('AGREEMENT_CUSTOMER_UNAVAILABLE');
        expect(preview.problems.map(({ code }) => code)).toEqual([
            refusal.reason,
            'AGREEMENT_ALREADY_LIVE',
            'AGREEMENT_AMOUNT_OUT_OF_RANGE'
        ]);
    });
});

describe('AC-12.3, 12.7 and 12.8 what never refuses a MANUAL offer', () => {
    it.each([
        ['CARD', 'MANUAL'],
        ['MANUAL', 'CARD']
    ] as const)('a plan version that lists only %s, offered as %s', async (listed, method) => {
        const { userId, actor } = await people();
        const planVersionId = await seedPrivatePlanVersion(getServiceTestDb(), {
            vertical: V.PARTNER,
            paymentMethods: [listed]
        });
        const lines = [{ vertical: V.PARTNER, planVersionId }];
        const request =
            method === 'MANUAL' ? manual({ userId, lines }) : offerRequest({ userId, lines });

        await expect(offer(actor, request)).resolves.toHaveProperty('agreementId');
        expect((await written(userId)).versions.map((v) => v.paymentMethod)).toEqual([method]);
    });

    it('the paid-signups freeze', async () => {
        const { userId, actor } = await people();
        await getServiceTestDb()
            .insert(platformSettings)
            .values({
                key: 'billing.paidSignupsFreeze',
                value: { frozen: true },
                updatedBy: actor.id
            });

        await expect(
            offer(actor, manual({ userId, lines: [await lineOf(V.VENUE)] }))
        ).resolves.toHaveProperty('agreementId');
    });

    it('an amount above the card cap, which a CARD offer refuses', async () => {
        const { userId, actor } = await people();
        const lines = [await lineOf(V.VENUE)];
        const amountMinor = 2_000_000_000;

        await expect(
            offer(actor, offerRequest({ userId, lines, amountMinor }))
        ).rejects.toMatchObject({ reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE' });
        await expect(offer(actor, manual({ userId, lines, amountMinor }))).resolves.toHaveProperty(
            'agreementId'
        );
    });

    it('but an amount of zero is refused, as are grace days and no method', async () => {
        const { userId, actor } = await people();
        const lines = [await lineOf(V.VENUE)];

        const { refusal, preview } = await both(actor, manual({ userId, lines, amountMinor: 0 }));
        expect(refusal).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
        });
        expect(preview.problems[0]?.code).toBe(refusal.reason);
        await expect(offer(actor, manual({ userId, lines, graceDays: 5 }))).rejects.toMatchObject({
            code: 'VALIDATION_ERROR'
        });
        const { paymentMethod: _none, ...bare } = manual({ userId, lines });
        await expect(offer(actor, bare as AgreementCreateRequest)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR'
        });
        expect((await written(userId)).agreements).toEqual([]);
    });
});
