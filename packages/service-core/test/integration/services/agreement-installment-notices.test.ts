// HOS-3396 (A4b.7): opening an installment of an agreement tells its customer and staff.
import {
    and,
    emailOutbox,
    eq,
    manualPayments,
    PlatformSettingsModel,
    platformSettings,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { readAgreementHowToPay } from '../../../src/services/billing/agreement/read-agreement-how-to-pay.js';
import { enqueueManualInstallmentOpenedNotice } from '../../../src/services/billing/subscription/manual-installment-opened-notice.js';
import { enqueueManualInstallmentUnpaidNotice } from '../../../src/services/billing/subscription/manual-installment-unpaid-notice.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { threeLines } from './support/agreement-lifecycle-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

const HOW_TO_PAY = 'billing.manualPaymentInstructions';
const OPENED = 'billing.manual-installment-opened';
const UNPAID = 'billing.manual-installment-unpaid';
/** 00:00 of January 11 in Argentina: the last day to pay is the 10th. */
const dueAt = new Date('2027-01-11T03:00:00.000Z');
const payers: string[] = [];

async function setHowToPay(input: { readonly text: string; readonly userId: string }) {
    await new PlatformSettingsModel().upsertByKey(HOW_TO_PAY, { text: input.text }, input.userId);
}
const clearHowToPay = () =>
    getServiceTestDb().delete(platformSettings).where(eq(platformSettings.key, HOW_TO_PAY));

afterEach(async () => {
    await clearHowToPay();
    for (const id of payers.splice(0))
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.userId, id));
});
afterAll(closeServiceTestPool);

/** A MANUAL agreement of three lines with one open installment. */
async function openInstallment(
    input: Omit<Parameters<typeof seedAgreement>[0], 'tx'> & { readonly periodStart?: Date } = {}
) {
    const { periodStart = agreementFixtureNow, ...seed } = input;
    const db = getServiceTestDb();
    const agreement = await db.transaction((tx) =>
        seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            amountMinor: 9_000,
            lines: threeLines,
            ...seed
        })
    );
    payers.push(agreement.userId);
    const [installment] = await db
        .insert(manualPayments)
        .values({ subscriptionId: agreement.payerId, periodStart, status: 'AWAITING' })
        .returning();
    if (!installment) throw new Error('Installment missing');
    const payer = async () => {
        const [row] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, agreement.payerId));
        if (!row) throw new Error('Payer missing');
        return row;
    };
    const opened = async (
        extra: { readonly firstInstallment?: boolean; readonly dueAt?: Date } = {},
        ports?: Parameters<typeof enqueueManualInstallmentOpenedNotice>[1]
    ) => {
        const subscription = await payer();
        return db.transaction((tx) =>
            enqueueManualInstallmentOpenedNotice(
                {
                    tx,
                    subscription,
                    manualPaymentId: installment.id,
                    periodStart,
                    dueAt,
                    firstInstallment: false,
                    ...extra
                },
                ports
            )
        );
    };
    const mails = () =>
        db
            .select()
            .from(emailOutbox)
            .where(
                and(
                    eq(emailOutbox.recipientUserId, agreement.userId),
                    eq(emailOutbox.template, OPENED)
                )
            );
    return { ...agreement, installmentId: installment.id, periodStart, opened, mails };
}

const agreementSubject = {
    tradeName: 'Integration agreement',
    lines: ['accommodation', 'partner', 'venue'].map((vertical) => ({
        vertical,
        planName: 'Private plan',
        complements: []
    })),
    items: ['Integration benefit']
};

describe('the installment mail of an agreement (AC-12.4, AC-12.22)', () => {
    it('is one for the payer, with its lines, the amount of the version and the last day to pay', async () => {
        // Arrange
        const f = await openInstallment();

        // Act
        const results = [await f.opened(), await f.opened()];

        // Assert
        expect(results).toEqual([{ enqueued: true }, { enqueued: false }]);
        const rows = await f.mails();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.recipientEmail).toBe(`${f.userId}@example.test`);
        expect(rows[0]?.payload).toEqual({
            manualPaymentId: f.installmentId,
            subscriptionId: f.payerId,
            locale: 'es',
            agreement: agreementSubject,
            accountUnclaimed: false,
            amountMinor: 9_000,
            currency: 'ARS',
            lastPayableDay: '2027-01-10',
            howToPay: null,
            firstInstallment: false
        });
    });

    it('the first installment, born with the offer, takes the amount of the offered version', async () => {
        const f = await openInstallment({ state: 'PENDING' });
        await f.opened({ firstInstallment: true });
        expect((await f.mails())[0]?.payload).toMatchObject({
            amountMinor: 9_000,
            lastPayableDay: '2027-01-10',
            firstInstallment: true
        });
    });

    // The offer's window can end at any hour, not only at midnight like a later installment.
    it.each([
        ['21:00', '2027-01-11T00:00:00.000Z'],
        ['23:59', '2027-01-11T02:59:59.999Z']
    ])('due at %s of January 10 in Argentina, its last day is the 9th', async (_time, due) => {
        const f = await openInstallment({ state: 'PENDING' });
        await f.opened({ firstInstallment: true, dueAt: new Date(due) });
        expect((await f.mails())[0]?.payload).toMatchObject({ lastPayableDay: '2027-01-09' });
    });

    it('takes the amount of the version in force when the installment opened', async () => {
        // Arrange: a decrease the day after this installment's period started
        const f = await openInstallment();
        await seedDecrease({
            agreement: f,
            amountMinor: 6_000,
            status: 'ACTIVE',
            createdAt: new Date(f.periodStart.getTime() + 86_400_000)
        });
        const later = await openInstallment({
            periodStart: new Date(agreementFixtureNow.getTime() + 6 * 86_400_000)
        });
        await seedDecrease({
            agreement: later,
            amountMinor: 6_000,
            status: 'ACTIVE',
            createdAt: new Date(agreementFixtureNow.getTime() + 86_400_000)
        });

        // Act
        await f.opened();
        await later.opened();

        // Assert
        expect((await f.mails())[0]?.payload).toMatchObject({ amountMinor: 9_000 });
        expect((await later.mails())[0]?.payload).toMatchObject({ amountMinor: 6_000 });
    });

    it('says the account is unclaimed', async () => {
        const f = await openInstallment();
        await getServiceTestDb()
            .update(users)
            .set({ provisionedAt: new Date() })
            .where(eq(users.id, f.userId));
        await f.opened();
        expect((await f.mails())[0]?.payload).toMatchObject({ accountUnclaimed: true });
    });

    it.each([
        ['is in another currency', 'USD'],
        ['cannot be resolved', null]
    ] as const)('throws, and writes nothing, when the amount %s', async (_case, currency) => {
        const f = await openInstallment();
        const expected = currency
            ? ({
                  kind: 'COMPARABLE',
                  amountMinor: 1,
                  currency,
                  source: 'AGREEMENT_VERSION'
              } as const)
            : ({ kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' } as const);
        await expect(
            f.opened({}, { expectedAmounts: { expectedAmount: async () => expected } })
        ).rejects.toThrow('no amount in ARS');
        expect(await f.mails()).toEqual([]);
    });

    it('throws when there is nobody to notify', async () => {
        const f = await openInstallment();
        await getServiceTestDb().update(users).set({ email: '' }).where(eq(users.id, f.userId));
        await expect(f.opened()).rejects.toThrow('no agreement or recipient');
        await getServiceTestDb()
            .update(users)
            .set({ email: `${f.userId}@example.test` })
            .where(eq(users.id, f.userId));
    });
});

describe('how to pay an agreement (AC-12.54)', () => {
    it('is null while the setting is absent or blank', async () => {
        const f = await openInstallment();
        expect(await readAgreementHowToPay()).toBeNull();
        await setHowToPay({ text: '  \n ', userId: f.userId });
        expect(await readAgreementHowToPay()).toBeNull();
    });

    it('is frozen in the mail as staff wrote it, trimmed, and a later edit does not move it', async () => {
        // Arrange
        const f = await openInstallment();
        await setHowToPay({ text: '\n CBU 123\nAlias <b>hospeda</b> \n', userId: f.userId });

        // Act
        await f.opened();
        await setHowToPay({ text: 'Otro CBU', userId: f.userId });

        // Assert
        expect((await f.mails())[0]?.payload).toMatchObject({
            howToPay: 'CBU 123\nAlias <b>hospeda</b>'
        });
        expect(await readAgreementHowToPay()).toBe('Otro CBU');
    });

    it('refuses a stored value nobody could have written through the panel', async () => {
        const f = await openInstallment();
        await new PlatformSettingsModel().upsertByKey(HOW_TO_PAY, { texto: 'x' }, f.userId);
        await expect(readAgreementHowToPay()).rejects.toThrow('failed schema validation');
    });
});

describe('the staff notice of an installment', () => {
    /** Notifies one staff member about an installment and returns the payload. */
    async function staffPayload(
        f: Pick<Awaited<ReturnType<typeof openInstallment>>, 'installmentId' | 'periodStart'> & {
            readonly payerId: string;
        },
        subject: { readonly vertical: string } | { readonly agreementDueAt: Date }
    ) {
        const db = getServiceTestDb();
        const staffId = crypto.randomUUID();
        const email = `${staffId}@example.test`;
        await db.insert(users).values({ id: staffId, slug: staffId, email });
        const result = await db.transaction((tx) =>
            enqueueManualInstallmentUnpaidNotice(
                {
                    tx,
                    manualPaymentId: f.installmentId,
                    subscriptionId: f.payerId,
                    periodStart: f.periodStart,
                    openedAt: f.periodStart,
                    firstInstallment: true,
                    ...subject
                },
                { recipients: { list: async () => [{ userId: staffId, email }] } }
            )
        );
        expect(result).toEqual({ enqueued: 1 });
        const [row] = await db
            .select()
            .from(emailOutbox)
            .where(and(eq(emailOutbox.recipientUserId, staffId), eq(emailOutbox.template, UNPAID)));
        return row?.payload;
    }
    const facts = (f: Parameters<typeof staffPayload>[0]) => ({
        manualPaymentId: f.installmentId,
        subscriptionId: f.payerId,
        periodStart: f.periodStart.toISOString(),
        openedAt: f.periodStart.toISOString(),
        firstInstallment: true
    });

    it('names the agreement and its lines instead of a vertical', async () => {
        const f = await openInstallment();
        await setHowToPay({ text: 'CBU 123', userId: f.userId });
        expect(await staffPayload(f, { agreementDueAt: dueAt })).toEqual({
            ...facts(f),
            agreement: agreementSubject,
            accountUnclaimed: false,
            lastPayableDay: '2027-01-10',
            howToPay: 'CBU 123'
        });
    });

    it('keeps the vertical of any other subscription', async () => {
        const f = await openInstallment();
        const ordinary = { ...f, payerId: f.childIds[0] ?? '' };
        expect(await staffPayload(ordinary, { vertical: 'partner' })).toEqual({
            ...facts(ordinary),
            vertical: 'partner'
        });
    });

    it.each([
        '',
        'partner'
    ])('throws for an agreement payer told with the vertical "%s" and no due date', async (vertical) => {
        const f = await openInstallment();
        await expect(staffPayload(f, { vertical })).rejects.toThrow('needs its due date');
    });

    it('throws when the subscription is not an agreement payer', async () => {
        const f = await openInstallment();
        await expect(
            staffPayload({ ...f, payerId: f.childIds[0] ?? '' }, { agreementDueAt: dueAt })
        ).rejects.toThrow('no agreement to name');
    });
});
