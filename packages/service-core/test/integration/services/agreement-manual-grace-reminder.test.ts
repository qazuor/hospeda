import {
    billingDeadlineVersions,
    desc,
    emailOutbox,
    eq,
    getDb,
    manualPayments,
    subscriptions,
    users
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger';
import { registerManualPayment } from '../../../src/services/billing/subscription/register-manual-payment.service';
import { sendGraceReminders } from '../../../src/services/billing/subscription/send-grace-reminders.service';
import { seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool } from './helpers';
import { MANUAL_DUE, MANUAL_SUSPENDS, staffActor } from './support/agreement-manual-cycle-fixtures';
import { withAgreementReads } from './support/agreement-read-fixtures';

const run = () =>
    sendGraceReminders(
        { limit: 10_000 },
        { clock: { now: () => new Date('2027-02-08T15:00:00Z') } }
    );
afterEach(() => vi.restoreAllMocks());
afterAll(closeServiceTestPool);

async function fixture(daysBefore?: readonly number[]) {
    const tx = getDb();
    const [latest] = await tx
        .select()
        .from(billingDeadlineVersions)
        .orderBy(desc(billingDeadlineVersions.version))
        .limit(1);
    if (!latest) throw new Error('Missing deadline fixture');
    const { '20': _ignored, ...values } = latest.values;
    await tx.insert(billingDeadlineVersions).values({
        version: latest.version + 1,
        createdAt: new Date('2027-01-01T00:00:00Z'),
        values: { ...values, ...(daysBefore ? { '20': { daysBefore: [...daysBefore] } } : {}) }
    });
    const f = await seedAgreement({
        tx,
        paymentMethod: 'MANUAL',
        state: 'GRACE',
        lines: Object.values(VerticalEnum).map((vertical) => ({ vertical }))
    });
    await tx
        .update(subscriptions)
        .set({ graceStartedAt: MANUAL_DUE, graceEndsAt: MANUAL_SUSPENDS })
        .where(eq(subscriptions.userId, f.userId));
    const [installment] = await tx
        .insert(manualPayments)
        .values({ subscriptionId: f.payerId, periodStart: MANUAL_DUE, status: 'AWAITING' })
        .returning();
    if (!installment) throw new Error('Missing installment fixture');
    vi.spyOn(creditedPaymentsFromLedger, 'hasCreditedPayment').mockResolvedValue(true);
    const messages = async () =>
        tx.select().from(emailOutbox).where(eq(emailOutbox.template, 'billing.grace-reminder'));
    return { ...f, manualPaymentId: installment.id, messages };
}

describe('manual agreement grace reminder', () => {
    it('AC-16.5 sends one reminder for five lines, with the 10th as the last payable day', async () => {
        await withAgreementReads(async () => {
            const f = await fixture([3]);
            const result = await run();
            expect(result.rows.find((row) => row.subscriptionId === f.payerId)?.outcome).toBe(
                'ENQUEUED'
            );
            const messages = (await f.messages()).filter((row) => row.recipientUserId === f.userId);
            expect(messages).toHaveLength(1);
            expect(messages[0]?.payload).toMatchObject({
                subscriptionId: f.payerId,
                paymentMethod: 'MANUAL',
                lastPayableDay: '2027-02-10',
                daysBefore: 3
            });
            await run();
            expect(
                (await f.messages()).filter((row) => row.recipientUserId === f.userId)
            ).toHaveLength(1);
        });
    });

    it('AC-16.7 sends nothing after payment registered on the 2nd', async () => {
        await withAgreementReads(async (tx) => {
            const f = await fixture([3]);
            const actor = staffActor();
            await tx
                .insert(users)
                .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
            await registerManualPayment(
                { actor, subscriptionId: f.payerId, manualPaymentId: f.manualPaymentId },
                { clock: { now: () => new Date('2027-02-02T15:00:00Z') } }
            );
            const result = await run();
            expect(result.rows.some((row) => row.subscriptionId === f.payerId)).toBe(false);
            expect((await f.messages()).filter((row) => row.recipientUserId === f.userId)).toEqual(
                []
            );
        });
    });

    it('AC-16.8 completes without sending when the frozen deadline version lacks PLAZO:20', async () => {
        await withAgreementReads(async () => {
            const f = await fixture();
            const result = await run();
            expect(result.rows.find((row) => row.subscriptionId === f.payerId)?.outcome).toBe(
                'NO_DEADLINE'
            );
            expect((await f.messages()).filter((row) => row.recipientUserId === f.userId)).toEqual(
                []
            );
        });
    });
});
