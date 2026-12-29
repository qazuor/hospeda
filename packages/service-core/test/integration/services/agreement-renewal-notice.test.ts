/** HOS-3574 (AC-16.1, AC-16.5, AC-16.6): one renewal notice per CARD agreement, from its payer. */
import { type DrizzleClient, eq, sql, subscriptions, users } from '@repo/db';
import { type BillingDeadlineValues, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRenewalNotice } from '../../../src/services/billing/subscription/renewal-notice';
import { sendRenewalNotices } from '../../../src/services/billing/subscription/send-renewal-notices.service';
import { seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { readMailsTo } from './support/agreement-notice-outbox';
import {
    currentVersion,
    ensureBillingDeadlineVersion1,
    readOutboxRows,
    renewalNow,
    seedRenewalSubscription
} from './support/renewal-notice-fixtures';

afterAll(closeServiceTestPool);

const CHARGE_DAY = '2001-07-01';
const fiveLines = Object.values(VerticalEnum).map((vertical) => ({ vertical }));

/** A seeded agreement whose payer and children all carry the next charge date. */
async function seedCharging(
    tx: DrizzleClient,
    input: Omit<Parameters<typeof seedAgreement>[0], 'tx'> & { readonly chargeDay?: string } = {}
) {
    const { chargeDay = CHARGE_DAY, ...seed } = input;
    const agreement = await seedAgreement({ tx, ...seed });
    await tx
        .update(subscriptions)
        .set({ nextChargeAt: renewalNow(chargeDay) })
        .where(eq(subscriptions.userId, agreement.userId));
    return agreement;
}

function run(
    tx: DrizzleClient,
    day: string,
    options: { readonly limit?: number; readonly values?: BillingDeadlineValues } = {}
) {
    return sendRenewalNotices(
        { limit: options.limit ?? 50, db: tx },
        {
            clock: { now: () => renewalNow(day) },
            readCurrentDeadlines: async () => currentVersion(options.values)
        }
    );
}

const inRollback = (body: (tx: DrizzleClient) => Promise<void>) =>
    withServiceTestTransaction(async (tx) => {
        await ensureBillingDeadlineVersion1(tx);
        await body(tx);
    });

/** 2001 instants keep the run clear of rows committed by other suites. */
describe('the renewal notice of a CARD agreement', () => {
    it.each([
        'monthly',
        'annual'
    ] as const)('AC-16.1: %s, one mail 5 days before and one the day before, naming the agreement', async (cycle) => {
        await inRollback(async (tx) => {
            // Arrange
            const { userId, payerId } = await seedCharging(tx, {
                cycle,
                lines: [{ vertical: 'venue' }]
            });

            // Act
            await run(tx, '2001-06-25');
            const early = await readMailsTo(tx, userId);
            const fiveDays = await run(tx, '2001-06-26');
            const first = await readMailsTo(tx, userId);
            await run(tx, '2001-06-28');
            const between = await readMailsTo(tx, userId);
            await run(tx, '2001-06-30');
            const mails = await readMailsTo(tx, userId);

            // Assert
            expect(early).toEqual([]);
            expect(fiveDays.rows).toContainEqual({
                subscriptionId: payerId,
                outcome: 'ENQUEUED',
                milestone: 'renov:-5d'
            });
            expect(first).toHaveLength(1);
            expect(between).toHaveLength(1);
            expect(mails).toHaveLength(2);
            expect(mails.map((mail) => mail.payload.daysBefore).sort()).toEqual([1, 5]);
            expect(first[0]).toMatchObject({
                template: 'billing.renewal-upcoming',
                recipientEmail: `${userId}@example.test`
            });
            expect(first[0]?.payload).toEqual({
                subscriptionId: payerId,
                agreement: {
                    tradeName: 'Integration agreement',
                    lines: [{ vertical: 'venue', planName: 'Private plan', complements: [] }],
                    items: ['Integration benefit']
                },
                accountUnclaimed: false,
                locale: 'es',
                renewalDate: CHARGE_DAY,
                daysBefore: 5,
                paymentMethod: 'CARD',
                deadlinesVersion: 1
            });
            expect(first[0]?.dedupKey).toContain(payerId);
        });
    });

    it('AC-16.5: five lines are one mail, and no child is ever picked', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId, childIds } = await seedCharging(tx, { lines: fiveLines });

            const result = await run(tx, '2001-06-26');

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
            const { userId, payerId } = await seedCharging(tx);

            await run(tx, '2001-06-26');
            const again = await run(tx, '2001-06-26');

            expect(again.rows).toContainEqual({
                subscriptionId: payerId,
                outcome: 'ALREADY_ENQUEUED',
                milestone: 'renov:-5d'
            });
            expect(await readMailsTo(tx, userId)).toHaveLength(1);
        });
    });

    it('AC-16.6: a run cut halfway is completed by the next one, without repeating a mail', async () => {
        await inRollback(async (tx) => {
            // The first agreement charges a moment earlier, so a page of one stops after it.
            const first = await seedCharging(tx);
            const second = await seedCharging(tx);
            await tx
                .update(subscriptions)
                .set({ nextChargeAt: new Date(`${CHARGE_DAY}T11:00:00.000Z`) })
                .where(eq(subscriptions.id, first.payerId));

            await run(tx, '2001-06-26', { limit: 1 });
            const cut = [
                (await readMailsTo(tx, first.userId)).length,
                (await readMailsTo(tx, second.userId)).length
            ];
            await run(tx, '2001-06-26');

            expect(cut).toEqual([1, 0]);
            expect(await readMailsTo(tx, first.userId)).toHaveLength(1);
            expect(await readMailsTo(tx, second.userId)).toHaveLength(1);
        });
    });

    it('takes the days from the deadlines in force, not from the code', async () => {
        await inRollback(async (tx) => {
            const { userId } = await seedCharging(tx);
            const values = {
                ...(currentVersion().values as BillingDeadlineValues),
                '13': { daysBefore: [9, 2] }
            } as BillingDeadlineValues;

            await run(tx, '2001-06-22', { values });

            const mails = await readMailsTo(tx, userId);
            expect(mails.map((mail) => mail.payload.daysBefore)).toEqual([9]);
        });
    });

    it('says when the account was never claimed, and writes in its language', async () => {
        await inRollback(async (tx) => {
            const { userId } = await seedCharging(tx);
            await tx
                .update(users)
                .set({
                    provisionedAt: renewalNow('2001-06-01'),
                    settings: sql`'{"languageWeb":"pt"}'::jsonb`
                })
                .where(eq(users.id, userId));

            await run(tx, '2001-06-26');

            const [mail] = await readMailsTo(tx, userId);
            expect(mail?.payload).toMatchObject({ accountUnclaimed: true, locale: 'pt' });
        });
    });

    it('leaves a MANUAL agreement out, picked by the job or not (its notice is phase 4b)', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId } = await seedCharging(tx, { paymentMethod: 'MANUAL' });

            const result = await run(tx, '2001-06-26');
            const direct = await applyRenewalNotice({
                tx,
                subscriptionId: payerId,
                now: renewalNow('2001-06-26'),
                current: currentVersion()
            });

            expect(result.rows.map((row) => row.subscriptionId)).not.toContain(payerId);
            expect(direct).toEqual({ outcome: 'SKIPPED', milestone: null, stamped: false });
            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });

    it('skips a child even when it is applied directly', async () => {
        await inRollback(async (tx) => {
            const { userId, childIds } = await seedCharging(tx);

            const direct = await applyRenewalNotice({
                tx,
                subscriptionId: childIds[0] as string,
                now: renewalNow('2001-06-26'),
                current: currentVersion()
            });

            expect(direct.outcome).toBe('SKIPPED');
            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });

    it.each([
        'GRACE',
        'CANCEL_SCHEDULED',
        'SUSPENDED'
    ] as const)('sends nothing for a payer in %s', async (state) => {
        await inRollback(async (tx) => {
            const { userId } = await seedCharging(tx, { state });

            await run(tx, '2001-06-26');

            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });
});

describe('the renewal notice of an ordinary subscription', () => {
    it('carries exactly the fields it always did', async () => {
        await inRollback(async (tx) => {
            const seeded = await seedRenewalSubscription(tx, {
                nextChargeAt: renewalNow(CHARGE_DAY)
            });

            await run(tx, '2001-06-26');

            const [mail] = await readOutboxRows(tx, seeded.subscriptionId);
            expect(mail?.payload).toEqual({
                subscriptionId: seeded.subscriptionId,
                vertical: 'accommodation',
                planName: expect.any(String),
                renewalDate: CHARGE_DAY,
                daysBefore: 5,
                paymentMethod: 'CARD',
                deadlinesVersion: 1
            });
        });
    });

    it('skips the subscription of an add-on even when it is applied directly', async () => {
        await inRollback(async (tx) => {
            const { subscriptionId, userId } = await seedRenewalSubscription(tx, {
                nextChargeAt: renewalNow(CHARGE_DAY)
            });
            await tx
                .update(subscriptions)
                .set({ class: 'COMPLEMENTO' })
                .where(eq(subscriptions.id, subscriptionId));

            const direct = await applyRenewalNotice({
                tx,
                subscriptionId,
                now: renewalNow('2001-06-26'),
                current: currentVersion()
            });

            expect(direct).toEqual({ outcome: 'SKIPPED', milestone: null, stamped: false });
            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });

    it.each([
        'plan_version_id',
        'vertical'
    ])('still fails, and does not vanish, without its %s', async (column) => {
        await inRollback(async (tx) => {
            // The CHECKs forbid this row; they come back with the rollback.
            for (const name of ['principal_anchor', 'identity_not_null']) {
                await tx.execute(
                    sql.raw(`ALTER TABLE subscription DROP CONSTRAINT ck_subscription_${name}`)
                );
            }
            const seeded = await seedRenewalSubscription(tx, {
                nextChargeAt: renewalNow(CHARGE_DAY)
            });
            await tx.execute(
                sql`UPDATE subscription SET ${sql.raw(column)} = NULL WHERE id = ${seeded.subscriptionId}`
            );

            const result = await run(tx, '2001-06-26');

            expect(result.rows).toContainEqual({
                subscriptionId: seeded.subscriptionId,
                outcome: 'FAILED',
                milestone: null,
                error: 'Renewal notice recipient is incomplete'
            });
            expect(await readOutboxRows(tx, seeded.subscriptionId)).toEqual([]);
        });
    });
});
