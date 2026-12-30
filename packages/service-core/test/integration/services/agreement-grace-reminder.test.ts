/** HOS-3575 (AC-16.3, AC-16.5, AC-16.6, AC-16.8): one grace reminder per CARD agreement, from its payer. */
import { billingDeadlineVersions, type DrizzleClient, eq, subscriptions } from '@repo/db';
import type { BillingDeadlineValues, VerticalValue } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { applyGraceReminder } from '../../../src/services/billing/subscription/grace-reminder-notice';
import { sendGraceReminders } from '../../../src/services/billing/subscription/send-grace-reminders.service';
import { seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { readMailsTo } from './support/agreement-notice-outbox';
import { seedRenewalSubscription } from './support/renewal-notice-fixtures';

afterAll(closeServiceTestPool);

const GRACE_START = '2001-03-01';
const GRACE_END = '2001-03-20';
const fiveLines = Object.values(VerticalEnum).map((vertical) => ({ vertical }));

const graceReminderNow = (day: string) => new Date(`${day}T12:00:00.000Z`);

const baseValues: BillingDeadlineValues = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 },
    '21': { pageMinutes: 60, windowMarginMinutes: 60 }
};

/** Inserts the deadline version in force (created before the grace start) for the caller's tx. */
async function insertDeadline(
    tx: DrizzleClient,
    input: { readonly version: number; readonly daysBefore?: readonly number[] }
): Promise<void> {
    await tx
        .insert(billingDeadlineVersions)
        .values({
            version: input.version,
            createdAt: graceReminderNow('2001-02-01'),
            values: input.daysBefore
                ? { ...baseValues, '20': { daysBefore: [...input.daysBefore] } }
                : baseValues,
            changedKey: null
        })
        .onConflictDoNothing();
}

/** Seeds a CARD agreement in grace and moves its payer and children to the isolated 2001 window. */
async function seedGrace(
    tx: DrizzleClient,
    input: {
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly lines?: readonly { readonly vertical: VerticalValue }[];
    } = {}
) {
    const agreement = await seedAgreement({
        tx,
        paymentMethod: input.paymentMethod ?? 'CARD',
        state: 'GRACE',
        lines: input.lines ?? [{ vertical: 'venue' }]
    });
    await tx
        .update(subscriptions)
        .set({
            graceStartedAt: graceReminderNow(GRACE_START),
            graceEndsAt: graceReminderNow(GRACE_END)
        })
        .where(eq(subscriptions.userId, agreement.userId));
    return agreement;
}

function run(tx: DrizzleClient, day: string, options: { readonly limit?: number } = {}) {
    return sendGraceReminders(
        { limit: options.limit ?? 50, db: tx },
        { clock: { now: () => graceReminderNow(day) } }
    );
}

const inRollback = (body: (tx: DrizzleClient) => Promise<void>) =>
    withServiceTestTransaction((tx) => body(tx));

describe('the grace reminder of a CARD agreement', () => {
    it('AC-16.3: one mail per offset inside the grace, naming the agreement', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId } = await seedGrace(tx);
            await insertDeadline(tx, { version: 900001, daysBefore: [3, 1] });

            const result = await run(tx, '2001-03-17');

            expect(result.rows).toContainEqual({
                subscriptionId: payerId,
                outcome: 'ENQUEUED',
                milestone: 'grace:-3d'
            });
            const [mail] = await readMailsTo(tx, userId);
            expect(mail).toMatchObject({
                template: 'billing.grace-reminder',
                recipientEmail: `${userId}@example.test`
            });
            expect(mail?.payload).toEqual({
                subscriptionId: payerId,
                graceEndsAt: graceReminderNow(GRACE_END).toISOString(),
                daysBefore: 3,
                deadlinesVersion: 900001,
                paymentMethod: 'CARD',
                locale: 'es',
                agreement: {
                    tradeName: 'Integration agreement',
                    lines: [{ vertical: 'venue', planName: 'Private plan', complements: [] }],
                    items: ['Integration benefit']
                },
                accountUnclaimed: false
            });
        });
    });

    it('AC-16.5: five lines are one mail, and no child is ever picked', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId, childIds } = await seedGrace(tx, { lines: fiveLines });
            await insertDeadline(tx, { version: 900001, daysBefore: [3, 1] });

            const result = await run(tx, '2001-03-17');

            expect(childIds).toHaveLength(5);
            const handled = result.rows.map((row) => row.subscriptionId);
            expect(handled).toContain(payerId);
            for (const childId of childIds) expect(handled).not.toContain(childId);
            const mails = await readMailsTo(tx, userId);
            expect(mails).toHaveLength(1);
            expect(mails[0]?.payload.subscriptionId).toBe(payerId);
            const { lines } = mails[0]?.payload.agreement as { lines: { vertical: string }[] };
            expect(lines.map((line) => line.vertical).sort()).toEqual(
                fiveLines.map((line) => line.vertical).sort()
            );
        });
    });

    it('AC-16.6: a second run the same day sends nothing', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId } = await seedGrace(tx);
            await insertDeadline(tx, { version: 900001, daysBefore: [3, 1] });

            await run(tx, '2001-03-17');
            const again = await run(tx, '2001-03-17');

            expect(again.rows).toContainEqual({
                subscriptionId: payerId,
                outcome: 'ALREADY_ENQUEUED',
                milestone: 'grace:-3d'
            });
            expect(await readMailsTo(tx, userId)).toHaveLength(1);
        });
    });

    it('AC-16.8: no PLAZO:20 sends nothing and does not fail', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId } = await seedGrace(tx);
            await insertDeadline(tx, { version: 900001 });

            const result = await run(tx, '2001-03-17');

            // Its own row only: another file may have left a subscription in grace.
            expect(result.rows.filter((row) => row.subscriptionId === payerId)).toEqual([
                { subscriptionId: payerId, outcome: 'NO_DEADLINE', milestone: null }
            ]);
            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });

    it('includes a MANUAL agreement once through the job and direct application', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId } = await seedGrace(tx, { paymentMethod: 'MANUAL' });
            await insertDeadline(tx, { version: 900001, daysBefore: [3, 1] });

            const result = await run(tx, '2001-03-17');
            const direct = await applyGraceReminder({
                tx,
                subscriptionId: payerId,
                now: graceReminderNow('2001-03-17')
            });

            expect(result.rows.map((row) => row.subscriptionId)).toContain(payerId);
            expect(direct).toEqual({ outcome: 'ALREADY_ENQUEUED', milestone: 'grace:-3d' });
            expect(await readMailsTo(tx, userId)).toHaveLength(1);
        });
    });

    it('skips a child even when it is applied directly', async () => {
        await inRollback(async (tx) => {
            const { userId, childIds } = await seedGrace(tx);
            await insertDeadline(tx, { version: 900001, daysBefore: [3, 1] });

            const direct = await applyGraceReminder({
                tx,
                subscriptionId: childIds[0] as string,
                now: graceReminderNow('2001-03-17')
            });

            expect(direct.outcome).toBe('SKIPPED');
            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });
});

describe('the grace reminder of an ordinary subscription', () => {
    it('carries exactly the fields it always did', async () => {
        await inRollback(async (tx) => {
            const seeded = await seedRenewalSubscription(tx, {
                status: 'GRACE_PERIOD',
                nextChargeAt: graceReminderNow('2001-03-20')
            });
            await tx
                .update(subscriptions)
                .set({
                    graceStartedAt: graceReminderNow(GRACE_START),
                    graceEndsAt: graceReminderNow(GRACE_END)
                })
                .where(eq(subscriptions.id, seeded.subscriptionId));
            await insertDeadline(tx, { version: 900001, daysBefore: [3, 1] });

            await run(tx, '2001-03-17');

            const mails = await readMailsTo(tx, seeded.userId);
            expect(mails).toHaveLength(1);
            expect(mails[0]?.payload).toEqual({
                subscriptionId: seeded.subscriptionId,
                vertical: 'accommodation',
                graceEndsAt: graceReminderNow(GRACE_END).toISOString(),
                daysBefore: 3,
                deadlinesVersion: 900001,
                paymentMethod: 'CARD'
            });
        });
    });
});
