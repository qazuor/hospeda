/** HOS-3580 (AC-6.6, AC-16.5, AC-16.6): one access-ending reminder per agreement, from its payer. */
import { type DrizzleClient, eq, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { sendAccessEndingNotices } from '../../../src/services/billing/subscription/access-ending-notice';
import { type AgreementFixtureState, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { readMailsTo } from './support/agreement-notice-outbox';
import {
    currentVersion,
    renewalNow,
    seedRenewalSubscription
} from './support/renewal-notice-fixtures';

afterAll(closeServiceTestPool);

const END = new Date('2001-07-01T15:00:00.000Z');
const fiveLines = Object.values(VerticalEnum).map((vertical) => ({ vertical }));

async function seedEnding(
    tx: DrizzleClient,
    input: {
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly state?: AgreementFixtureState;
    } = {}
) {
    const agreement = await seedAgreement({
        tx,
        state: 'CANCEL_SCHEDULED',
        lines: fiveLines,
        ...input
    });
    await tx
        .update(subscriptions)
        .set({ serviceEndsAt: END })
        .where(eq(subscriptions.userId, agreement.userId));
    return agreement;
}

const run = (tx: DrizzleClient, day: string, limit = 50) =>
    sendAccessEndingNotices(
        { limit, db: tx },
        {
            clock: { now: () => renewalNow(day) },
            readDeadlineValues: async () => currentVersion().values
        }
    );

/** 2001 instants keep the run clear of rows committed by other suites. */
describe('the access-ending reminder of an agreement', () => {
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('%s: five lines ending are one mail that names the agreement', async (paymentMethod) => {
        await withServiceTestTransaction(async (tx) => {
            const { userId, payerId, childIds } = await seedEnding(tx, { paymentMethod });

            const early = await run(tx, '2001-06-25');
            const due = await run(tx, '2001-06-26');

            expect(childIds).toHaveLength(5);
            expect(early.rows.map((row) => row.subscriptionId)).not.toContain(payerId);
            expect(due.rows).toContainEqual({ subscriptionId: payerId, outcome: 'ENQUEUED' });
            for (const childId of childIds) {
                expect(due.rows.map((row) => row.subscriptionId)).not.toContain(childId);
            }
            const mails = await readMailsTo(tx, userId);
            expect(mails).toHaveLength(1);
            expect(mails[0]).toMatchObject({
                template: 'billing.access-ending',
                recipientEmail: `${userId}@example.test`
            });
            const { agreement, ...rest } = mails[0]?.payload as {
                agreement: { tradeName: string; lines: { vertical: string }[] };
            };
            expect(rest).toEqual({
                subscriptionId: payerId,
                accountUnclaimed: false,
                locale: 'es',
                serviceEndsAt: END.toISOString(),
                daysRemaining: 5
            });
            expect(agreement.tradeName).toBe('Integration agreement');
            expect(agreement.lines.map((line) => line.vertical).sort()).toEqual(
                fiveLines.map((line) => line.vertical).sort()
            );
            expect(mails[0]?.dedupKey).toContain(payerId);
        });
    });

    it('AC-16.6: later runs send nothing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId, payerId } = await seedEnding(tx);

            await run(tx, '2001-06-26');
            for (const day of ['2001-06-26', '2001-06-30']) {
                const again = await run(tx, day);
                expect(again.rows).toContainEqual({
                    subscriptionId: payerId,
                    outcome: 'ALREADY_ENQUEUED'
                });
            }

            expect(await readMailsTo(tx, userId)).toHaveLength(1);
        });
    });

    it('AC-16.6: a run cut halfway is completed by the next one', async () => {
        await withServiceTestTransaction(async (tx) => {
            const first = await seedEnding(tx);
            const second = await seedEnding(tx);

            await run(tx, '2001-06-26', 1);
            const cut =
                (await readMailsTo(tx, first.userId)).length +
                (await readMailsTo(tx, second.userId)).length;
            await run(tx, '2001-06-26');

            expect(cut).toBe(1);
            expect(await readMailsTo(tx, first.userId)).toHaveLength(1);
            expect(await readMailsTo(tx, second.userId)).toHaveLength(1);
        });
    });

    it.each(['ACTIVE', 'CANCELLED'] as const)('sends nothing for a payer in %s', async (state) => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedEnding(tx, { state });

            await run(tx, '2001-06-26');

            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });

    it('keeps the reminder of an ordinary subscription as it was', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { subscriptionId, userId } = await seedRenewalSubscription(tx, {
                status: 'CANCEL_SCHEDULED',
                nextChargeAt: null
            });
            await tx
                .update(subscriptions)
                .set({ serviceEndsAt: END })
                .where(eq(subscriptions.id, subscriptionId));

            await run(tx, '2001-06-26');

            const mails = await readMailsTo(tx, userId);
            expect(mails.map((mail) => mail.payload)).toEqual([
                {
                    subscriptionId,
                    vertical: 'accommodation',
                    planName: expect.any(String),
                    serviceEndsAt: END.toISOString(),
                    daysRemaining: 5
                }
            ]);
        });
    });

    it('never picks the subscription of an add-on', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { subscriptionId, userId } = await seedRenewalSubscription(tx, {
                status: 'CANCEL_SCHEDULED',
                nextChargeAt: null
            });
            await tx
                .update(subscriptions)
                .set({ class: 'COMPLEMENTO', serviceEndsAt: END })
                .where(eq(subscriptions.id, subscriptionId));

            await run(tx, '2001-06-26');

            expect(await readMailsTo(tx, userId)).toEqual([]);
        });
    });
});
