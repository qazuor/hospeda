/** HOS-3415 (A4b.26: AC-16.2): the notice of the next installment of a MANUAL agreement. */
import {
    type DrizzleClient,
    eq,
    PlatformSettingsModel,
    platformSettings,
    subscriptions,
    users
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRenewalNotice } from '../../../src/services/billing/subscription/renewal-notice';
import { sendRenewalNotices } from '../../../src/services/billing/subscription/send-renewal-notices.service';
import { seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { readMailsTo } from './support/agreement-notice-outbox';
import {
    currentVersion,
    ensureBillingDeadlineVersion1,
    renewalNow
} from './support/renewal-notice-fixtures';

afterAll(closeServiceTestPool);

/** 00:00 of the 1st in Argentina: the instant a later installment opens. */
const OPENS_AT = new Date('2001-07-01T03:00:00.000Z');
const HOW_TO_PAY = 'billing.manualPaymentInstructions';
const fiveLines = Object.values(VerticalEnum).map((vertical) => ({ vertical }));

async function seedCharging(tx: DrizzleClient) {
    const agreement = await seedAgreement({ tx, paymentMethod: 'MANUAL', lines: fiveLines });
    // The children carry the date too, so only their method keeps them out.
    await tx
        .update(subscriptions)
        .set({ nextChargeAt: OPENS_AT })
        .where(eq(subscriptions.userId, agreement.userId));
    return agreement;
}

const run = (tx: DrizzleClient, day: string) =>
    sendRenewalNotices(
        { limit: 50, db: tx },
        {
            clock: { now: () => renewalNow(day) },
            readCurrentDeadlines: async () => currentVersion()
        }
    );

const inRollback = (body: (tx: DrizzleClient) => Promise<void>) =>
    withServiceTestTransaction(async (tx) => {
        await ensureBillingDeadlineVersion1(tx);
        await tx.delete(platformSettings).where(eq(platformSettings.key, HOW_TO_PAY));
        await body(tx);
    });

async function setHowToPay(tx: DrizzleClient, input: { text: string; userId: string }) {
    await new PlatformSettingsModel().upsertByKey(
        HOW_TO_PAY,
        { text: input.text },
        input.userId,
        tx
    );
}

describe('the renewal notice of a MANUAL agreement', () => {
    it('AC-16.2: one mail at each offset says when it opens, until when and how to pay', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId } = await seedCharging(tx);
            await setHowToPay(tx, { text: 'Alias: hospeda.pagos\nTitular: Hospeda', userId });

            await run(tx, '2001-06-25');
            const early = await readMailsTo(tx, userId);
            await run(tx, '2001-06-26');
            const first = await readMailsTo(tx, userId);
            await run(tx, '2001-06-30');
            const mails = await readMailsTo(tx, userId);

            expect(early).toEqual([]);
            expect(first).toHaveLength(1);
            expect(mails.map((mail) => mail.payload.daysBefore).sort()).toEqual([1, 5]);
            expect(first[0]?.payload).toMatchObject({
                subscriptionId: payerId,
                paymentMethod: 'MANUAL',
                renewalDate: '2001-07-01',
                lastPayableDay: '2001-07-10',
                howToPay: 'Alias: hospeda.pagos\nTitular: Hospeda',
                accountUnclaimed: false,
                locale: 'es'
            });
        });
    });

    it('AC-16.5: five lines are one mail, a repeated run adds none and no child is picked', async () => {
        await inRollback(async (tx) => {
            const { userId, payerId, childIds } = await seedCharging(tx);

            const result = await run(tx, '2001-06-26');
            const again = await run(tx, '2001-06-26');

            const handled = result.rows.map((row) => row.subscriptionId);
            expect(childIds).toHaveLength(5);
            expect(handled).toContain(payerId);
            for (const childId of childIds) expect(handled).not.toContain(childId);
            expect(again.rows).toContainEqual({
                subscriptionId: payerId,
                outcome: 'ALREADY_ENQUEUED',
                milestone: 'renov:-5d'
            });
            const mails = await readMailsTo(tx, userId);
            expect(mails).toHaveLength(1);
            // Staff wrote no instructions: the renderer shows its own default.
            expect(mails[0]?.payload).not.toHaveProperty('howToPay');
        });
    });

    it('a child applied directly is skipped', async () => {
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

    it('tells an unclaimed account so', async () => {
        await inRollback(async (tx) => {
            const { userId } = await seedCharging(tx);
            await tx
                .update(users)
                .set({ provisionedAt: renewalNow('2001-06-01') })
                .where(eq(users.id, userId));

            await run(tx, '2001-06-26');

            const [mail] = await readMailsTo(tx, userId);
            expect(mail?.payload).toMatchObject({ accountUnclaimed: true });
        });
    });
});
