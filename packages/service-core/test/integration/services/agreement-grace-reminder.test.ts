/**
 * HOS-3594 (AC-6.8): an agreement in grace must not send one reminder per child. The single
 * reminder of its payer (AC-16.3, AC-16.4) is not written yet, so today it sends none.
 */
import { billingDeadlineVersions, type DrizzleClient, desc, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { applyGraceReminder } from '../../../src/services/billing/subscription/grace-reminder-notice.js';
import { sendGraceReminders } from '../../../src/services/billing/subscription/send-grace-reminders.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { readMailsTo } from './support/agreement-notice-outbox.js';
import { seedRenewalSubscription } from './support/renewal-notice-fixtures.js';

afterAll(closeServiceTestPool);

const instant = (day: string) => new Date(`${day}T15:00:00.000Z`);
const NOW = instant('2099-03-17');

/** Grace from 01/03 to 20/03, with a reminder due three days before. */
async function putInGrace(tx: DrizzleClient, userId: string): Promise<void> {
    await tx
        .update(subscriptions)
        .set({
            status: 'GRACE_PERIOD',
            graceStartedAt: instant('2099-03-01'),
            graceEndsAt: instant('2099-03-20')
        })
        .where(eq(subscriptions.userId, userId));
}

/** Publishes, inside the rolled back transaction, a reminder three days before the end. */
async function publishReminder(tx: DrizzleClient): Promise<void> {
    const [latest] = await tx
        .select()
        .from(billingDeadlineVersions)
        .orderBy(desc(billingDeadlineVersions.version))
        .limit(1);
    if (!latest) throw new Error('The migrations publish a deadline version');
    await tx.insert(billingDeadlineVersions).values({
        version: latest.version + 1,
        createdAt: instant('2099-02-01'),
        values: { ...latest.values, '20': { daysBefore: [3] } },
        changedKey: null
    });
}

describe('the grace reminder of an agreement', () => {
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('%s: no child is selected or mailed, while a standalone subscription is', async (paymentMethod) => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            await publishReminder(tx);
            const agreement = await seedAgreement({
                tx,
                state: 'GRACE',
                paymentMethod,
                lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
            });
            const standalone = await seedRenewalSubscription(tx, { nextChargeAt: null });
            await putInGrace(tx, agreement.userId);
            await putInGrace(tx, standalone.userId);

            // Act
            const result = await sendGraceReminders(
                { limit: 1000, db: tx },
                { clock: { now: () => NOW } }
            );

            // Assert
            const seen = result.rows.map((row) => row.subscriptionId);
            expect(agreement.childIds).toHaveLength(2);
            for (const id of [agreement.payerId, ...agreement.childIds])
                expect(seen).not.toContain(id);
            expect(await readMailsTo(tx, agreement.userId)).toEqual([]);
            expect(result.rows).toContainEqual({
                subscriptionId: standalone.subscriptionId,
                outcome: 'ENQUEUED',
                milestone: 'grace:-3d'
            });
            expect(await readMailsTo(tx, standalone.userId)).toHaveLength(1);
        });
    });

    it('a child handed straight to the notice is skipped', async () => {
        await withServiceTestTransaction(async (tx) => {
            await publishReminder(tx);
            const agreement = await seedAgreement({ tx, state: 'GRACE' });
            await putInGrace(tx, agreement.userId);
            const [childId] = agreement.childIds;
            if (!childId) throw new Error('Fixture has no child');

            const result = await applyGraceReminder({ tx, subscriptionId: childId, now: NOW });

            expect(result).toEqual({ outcome: 'SKIPPED', milestone: null });
            expect(await readMailsTo(tx, agreement.userId)).toEqual([]);
        });
    });
});
