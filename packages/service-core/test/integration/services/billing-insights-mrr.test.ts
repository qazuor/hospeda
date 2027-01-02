import {
    courtesyGrants,
    type DrizzleClient,
    eq,
    setDb,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { moneyEventsQuery, readBusinessMrr } from '../../../src/index.js';
import { cancelPausedSubscription } from '../../../src/services/billing/subscription/cancel-paused-subscription.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import { seedCoverageUser } from './support/coverage-fixtures.js';
import {
    seedInsightsPrincipal,
    seedInsightsPrincipals,
    seedInsightsPromo
} from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedCourtesy,
    seedMoneyPayment,
    seedOneTimeInstance,
    seedRecurringAddon
} from './support/insights-money-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

afterAll(closeServiceTestPool);

const NOW = new Date('2026-12-15T15:00:00.000Z');
const TOMORROW = new Date('2026-12-16T15:00:00.000Z');
const YESTERDAY = new Date('2026-12-14T15:00:00.000Z');
const actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};

const readMrr = (tx: DrizzleClient) =>
    readBusinessMrr({ actor }, { clock: { now: () => NOW }, executor: tx });

/** Runs a case that sees only the accounts it seeds. */
async function alone(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        await run(tx);
    });
}

describe('readBusinessMrr', () => {
    it('AC-F7a-7.1: adds the four cycles as a month, with every breakdown', async () => {
        await alone(async (tx) => {
            const monthly = await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            await seedInsightsPrincipals(tx, { like: monthly, count: 1 });
            await seedInsightsPrincipal(tx, { amountMinor: 3_000_000, cycle: 'quarterly' });
            await seedInsightsPrincipal(tx, {
                amountMinor: 6_000_000,
                cycle: 'semiannual',
                status: 'GRACE_PERIOD'
            });
            await seedInsightsPrincipal(tx, {
                amountMinor: 12_000_000,
                cycle: 'annual',
                paymentMethod: 'MANUAL'
            });
            await seedRecurringAddon(tx, {
                userId: monthly.userId,
                vertical: 'experience',
                price: 200_000
            });

            const mrr = await readMrr(tx);

            expect(mrr.total).toEqual({
                mrrMinor: 5_200_000,
                annualRunRateMinor: 62_400_000,
                subscriptions: 6
            });
            expect(mrr.byKind).toEqual({
                principal: { mrrMinor: 5_000_000, subscriptions: 5 },
                addon: { mrrMinor: 200_000, subscriptions: 1 },
                agreement: { mrrMinor: 0, subscriptions: 0 }
            });
            expect(mrr.byVertical).toEqual([
                { vertical: 'accommodation', mrrMinor: 5_000_000, subscriptions: 5 },
                { vertical: 'experience', mrrMinor: 200_000, subscriptions: 1 }
            ]);
            expect(mrr.byPlan.map((plan) => [plan.mrrMinor, plan.subscriptions])).toEqual([
                [2_000_000, 2],
                [1_000_000, 1],
                [1_000_000, 1],
                [1_000_000, 1]
            ]);
            expect(mrr.byPlan[0]).toMatchObject({
                planName: 'Coverage plan',
                vertical: 'accommodation'
            });
            // The add-on belongs to somebody who already pays.
            expect(mrr.customers).toBe(5);
        });
    });

    it('AC-F7a-7.3: only charging subscriptions add up, and what leaves goes apart', async () => {
        await alone(async (tx) => {
            await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            for (const status of [
                'PAUSED',
                'SUSPENDED',
                'PENDING_AUTHORIZATION',
                'CANCELLED',
                'ABANDONED',
                'CHARGE_DECLINED'
            ])
                await seedInsightsPrincipal(tx, { amountMinor: 1_000_000, status });
            await seedInsightsPrincipal(tx, {
                amountMinor: 2_400_000,
                cycle: 'annual',
                status: 'CANCEL_SCHEDULED'
            });

            const mrr = await readMrr(tx);

            expect(mrr.total).toMatchObject({ mrrMinor: 1_000_000, subscriptions: 1 });
            expect(mrr.customers).toBe(1);
            expect(mrr.leaving).toEqual({
                mrrMinor: 200_000,
                subscriptions: 1,
                unpricedCount: 0
            });
        });
    });

    it('AC-F7a-7.4: a customer with a courtesy adds nothing and counts as free', async () => {
        await alone(async (tx) => {
            const paused = { status: 'PAUSED', amountMinor: 1_000_000 };
            const live = await seedInsightsPrincipal(tx, paused);
            const over = await seedInsightsPrincipal(tx, paused);
            const stopped = await seedInsightsPrincipal(tx, paused);
            const team = await seedInsightsPrincipal(tx, paused);
            const courtesy = (row: { readonly id: string; readonly userId: string }) => ({
                userId: row.userId,
                subscriptionId: row.id
            });
            await seedCourtesy(tx, { ...courtesy(live), endsAt: TOMORROW });
            await seedCourtesy(tx, { ...courtesy(over), endsAt: YESTERDAY });
            await seedCourtesy(tx, { ...courtesy(stopped), endsAt: TOMORROW, balanceMonths: 1 });
            await seedCourtesy(tx, { ...courtesy(team), endsAt: TOMORROW });
            await makeInternal(tx, team.userId);
            const { userId: granted } = await seedCoverageUser(tx);
            const { userId: revoked } = await seedCoverageUser(tx);
            const anchors = [{ vertical: 'accommodation' }, { vertical: 'experience' }];
            for (const beneficiaryUserId of [live.userId, granted, team.userId])
                await seedPermanentGrant(tx, { beneficiaryUserId, grantedBy: granted, anchors });
            await seedPermanentGrant(tx, {
                beneficiaryUserId: revoked,
                grantedBy: granted,
                anchors,
                revoked: true
            });

            const mrr = await readMrr(tx);

            expect(mrr.total).toEqual({ mrrMinor: 0, annualRunRateMinor: 0, subscriptions: 0 });
            expect(mrr.free).toEqual({ courtesy: 1, permanentGrant: 2, customers: 2 });
        });
    });

    it('AC-F7a-7.4: whoever cancels or loses a courtesy stops being a free customer', async () => {
        await alone(async (tx) => {
            const seedOnCourtesy = async () => {
                const row = await seedInsightsPrincipal(tx, {
                    status: 'PAUSED',
                    paymentMethod: 'MANUAL'
                });
                await seedCourtesy(tx, {
                    userId: row.userId,
                    subscriptionId: row.id,
                    endsAt: TOMORROW
                });
                return row;
            };
            const cancelled = await seedOnCourtesy();
            const suspended = await seedOnCourtesy();
            expect((await readMrr(tx)).free).toMatchObject({ courtesy: 2, customers: 2 });

            const unexpected = async () => {
                throw new Error('unexpected add-on read');
            };
            const clock = { now: () => NOW };
            // The real service opens its own transaction: here it becomes a savepoint of the test's.
            setDb(tx);
            try {
                const result = await cancelPausedSubscription(
                    {
                        actor: { id: cancelled.userId, roles: [], permissions: [] },
                        subscriptionId: cancelled.id
                    },
                    {
                        clock,
                        provider: new FakePaymentProvider({
                            idNamespace: crypto.randomUUID(),
                            clock
                        }),
                        beforeCancelNotice: { beforeCancel: async () => 'SENT' },
                        coverageNotices: { emitCoverageChanged: async () => undefined },
                        orphanhood: { addonPolicy: unexpected, listing: unexpected },
                        complements: { addonPolicy: unexpected, listing: unexpected }
                    }
                );
                expect(result).toMatchObject({ outcome: 'CANCELLED' });
            } finally {
                setDb(getServiceTestDb());
            }
            expect((await readMrr(tx)).free).toMatchObject({ courtesy: 1, customers: 1 });

            // A chargeback suspends it and closes the pause, as S6 writes it.
            await tx
                .update(subscriptions)
                .set({ status: 'SUSPENDED' })
                .where(eq(subscriptions.id, suspended.id));
            await tx
                .update(subscriptionPauses)
                .set({ actualEndAt: NOW })
                .where(eq(subscriptionPauses.subscriptionId, suspended.id));
            expect((await readMrr(tx)).free).toMatchObject({ courtesy: 0, customers: 0 });
        });
    });

    const ofSubscription =
        (change: Partial<typeof subscriptions.$inferInsert>) => (tx: DrizzleClient, id: string) =>
            tx.update(subscriptions).set(change).where(eq(subscriptions.id, id));
    const ofPause =
        (change: Partial<typeof subscriptionPauses.$inferInsert>) =>
        (tx: DrizzleClient, id: string) =>
            tx
                .update(subscriptionPauses)
                .set(change)
                .where(eq(subscriptionPauses.subscriptionId, id));
    const ofGrant =
        (change: Partial<typeof courtesyGrants.$inferInsert>) => (tx: DrizzleClient, id: string) =>
            tx.update(courtesyGrants).set(change).where(eq(courtesyGrants.subscriptionId, id));

    it.each([
        ['the subscription is not paused', ofSubscription({ status: 'SUSPENDED' })],
        ['the subscription is an add-on', ofSubscription({ class: 'COMPLEMENTO' })],
        ['the pause ended', ofPause({ actualEndAt: NOW })],
        ['the customer asked for the pause', ofPause({ reason: 'CUSTOMER_REQUEST' })],
        ['the courtesy keeps a balance', ofGrant({ balanceMonths: 1 })],
        ['the courtesy is over', ofGrant({ endsAt: YESTERDAY })]
    ])('AC-F7a-7.4: it is no courtesy when only %s', async (_case, changeOne) => {
        await alone(async (tx) => {
            const { id, userId } = await seedInsightsPrincipal(tx, { status: 'PAUSED' });
            await seedCourtesy(tx, { userId, subscriptionId: id, endsAt: TOMORROW });
            expect((await readMrr(tx)).free.courtesy).toBe(1);
            await changeOne(tx, id);

            expect((await readMrr(tx)).free.courtesy).toBe(0);
        });
    });

    it('AC-F7a-7.5: promos come in, and the temporary ones say how much they hide', async () => {
        await alone(async (tx) => {
            const temporary = await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            const forever = await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            const promo = { discountKind: 'PERCENTAGE', value: 20 } as const;
            await seedInsightsPromo(tx, {
                subscription: temporary,
                ...promo,
                remainingCharges: 3
            });
            await seedInsightsPromo(tx, {
                subscription: forever,
                ...promo,
                remainingCharges: null
            });

            const mrr = await readMrr(tx);

            expect(mrr.total.mrrMinor).toBe(1_600_000);
            expect(mrr.temporaryPromosMinor).toBe(200_000);
        });
    });

    it('AC-F7a-7.6: a one-time add-on is income and not recurring revenue', async () => {
        await alone(async (tx) => {
            await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            const { instanceId } = await seedOneTimeInstance(tx);
            const paymentId = await seedMoneyPayment(tx, {
                addonInstanceId: instanceId,
                receiptAt: NOW
            });

            const events = moneyEventsQuery();
            const [event] = await tx.select().from(events).where(eq(events.id, paymentId));
            expect(event?.bucket).toBe('CREDITED');
            const mrr = await readMrr(tx);
            expect(mrr.total).toMatchObject({ mrrMinor: 1_000_000, subscriptions: 1 });
            expect(mrr.byKind.addon).toEqual({ mrrMinor: 0, subscriptions: 0 });
        });
    });

    it('AC-F7a-1.5: a team account never adds up', async () => {
        await alone(async (tx) => {
            await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            const team = await seedInsightsPrincipal(tx, { amountMinor: 9_000_000 });
            await makeInternal(tx, team.userId);

            expect((await readMrr(tx)).total).toMatchObject({
                mrrMinor: 1_000_000,
                subscriptions: 1
            });
        });
    });

    it('says how many have no known price and how many never paid', async () => {
        await alone(async (tx) => {
            const paid = await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            await seedMoneyPayment(tx, { subscriptionId: paid.id, coveredAt: YESTERDAY });
            await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            const { userId } = await seedCoverageUser(tx);
            for (const status of ['ACTIVE', 'CANCEL_SCHEDULED'])
                await tx.insert(subscriptions).values({
                    userId,
                    vertical: 'accommodation',
                    paymentMethod: 'CARD',
                    class: 'COMPLEMENTO',
                    status
                });

            const mrr = await readMrr(tx);

            expect(mrr.total.subscriptions).toBe(2);
            expect(mrr.unpricedCount).toBe(1);
            expect(mrr.leaving.unpricedCount).toBe(1);
            expect(mrr.withoutFirstCharge).toBe(1);
        });
    });

    it('refuses whoever cannot inspect subscriptions', async () => {
        await expect(
            readBusinessMrr({ actor: { ...actor, permissions: [] } }, { clock: { now: () => NOW } })
        ).rejects.toMatchObject({ code: ServiceErrorCode.FORBIDDEN });
    });
});

describe('AC-23.2: agreements in the monthly revenue', () => {
    it('adds monthly and annual payers once, keeps leaving apart and the rest out', async () => {
        await alone(async (tx) => {
            const lines = [{ vertical: 'accommodation' }, { vertical: 'venue' }] as const;
            const monthly = await seedAgreement({ tx, amountMinor: 4000, lines });
            await seedMoneyPayment(tx, {
                subscriptionId: monthly.payerId,
                coveredAt: YESTERDAY
            });
            await seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                cycle: 'annual',
                amountMinor: 120_000,
                lines
            });
            await seedAgreement({ tx, amountMinor: 3500, state: 'CANCEL_SCHEDULED', lines });
            await seedAgreement({ tx, amountMinor: 7000, state: 'SUSPENDED', lines });
            await seedAgreement({ tx, amountMinor: 8000, state: 'PENDING', lines });
            const internal = await seedAgreement({ tx, amountMinor: 9000, lines });
            await makeInternal(tx, internal.userId);

            const mrr = await readMrr(tx);

            expect(mrr.total).toMatchObject({ mrrMinor: 14_000, subscriptions: 2 });
            expect(mrr.byKind.agreement).toEqual({ mrrMinor: 14_000, subscriptions: 2 });
            expect(mrr.byKind.principal).toEqual({ mrrMinor: 0, subscriptions: 0 });
            expect(mrr.byVertical).toEqual([]);
            expect(mrr.byPlan).toEqual([]);
            expect(mrr.leaving).toEqual({ mrrMinor: 3500, subscriptions: 1, unpricedCount: 0 });
            expect(mrr.unpricedCount).toBe(0);
            expect(mrr.customers).toBe(2);
            expect(mrr.withoutFirstCharge).toBe(1);
        });
    });
});
