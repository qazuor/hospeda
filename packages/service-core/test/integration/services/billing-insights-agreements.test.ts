/**
 * HOS-3765 (AC-23.1): one agreement, one price. The payer carries it; its three children are
 * labelled as paid by the agreement and add nothing to any figure.
 */
import { agreementVersions, type DrizzleClient, eq, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    listSubscribers,
    listUnpaid,
    readBusinessMrr,
    readChargeProjection,
    readSubscriberPopulation,
    summarizeSubscribers
} from '../../../src/index.js';
import { priceSubscriptions } from '../../../src/services/billing/insights/price-subscriptions.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedInsightsPrincipal } from './support/insights-fixtures.js';
import { hideCommittedAccounts } from './support/insights-money-fixtures.js';

afterAll(closeServiceTestPool);

const actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};
const clock = { now: () => agreementFixtureNow };
const AMOUNT = 150_000;
const STANDALONE = 20_000;
const LINES = [
    { vertical: 'accommodation' },
    { vertical: 'venue' },
    { vertical: 'experience' }
] as const;
const listInput = {
    actor,
    page: 1,
    pageSize: 20,
    includeInternal: false,
    sort: 'nextChargeAt',
    order: 'asc'
} as const;

/** One agreement with three lines next to a standalone principal, alone in the database. */
async function alone(
    seed: Partial<Parameters<typeof seedAgreement>[0]>,
    run: (input: {
        readonly tx: DrizzleClient;
        readonly agreement: Awaited<ReturnType<typeof seedAgreement>>;
        readonly standaloneId: string;
    }) => Promise<void>
): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        const standalone = await seedInsightsPrincipal(tx, { amountMinor: STANDALONE });
        const agreement = await seedAgreement({ tx, amountMinor: AMOUNT, lines: LINES, ...seed });
        await run({ tx, agreement, standaloneId: standalone.id });
    });
}

const rowsOf = (tx: DrizzleClient, ids: readonly string[]) =>
    tx
        .select()
        .from(subscriptions)
        .then((rows) => rows.filter(({ id }) => ids.includes(id)));

describe('AC-23.1: the price of an agreement is on its payer only', () => {
    it.each([
        ['CARD', 'monthly', 1],
        ['MANUAL', 'annual', 12]
    ] as const)('%s %s: payer priced, children included', async (paymentMethod, cycle, months) => {
        await alone({ paymentMethod, cycle }, async ({ tx, agreement }) => {
            const { payerId, childIds, agreementId } = agreement;
            const rows = await rowsOf(tx, [payerId, ...childIds]);

            const prices = await priceSubscriptions({ rows, executor: tx });

            expect(prices.get(payerId)).toMatchObject({
                kind: 'PRICED',
                source: 'AGREEMENT',
                amountMinor: AMOUNT,
                everyMonths: months,
                agreementId
            });
            expect(childIds).toHaveLength(3);
            for (const id of childIds)
                expect(prices.get(id)).toEqual({ kind: 'INCLUDED', agreementId });
        });
    });

    it('lists the three children as paid by the agreement and counts one payer', async () => {
        await alone({}, async ({ tx, agreement, standaloneId }) => {
            const ports = { clock, executor: tx };

            const list = await listSubscribers(listInput, ports);
            const summary = await summarizeSubscribers({ actor }, ports);

            const children = list.items.filter((item) => item.situation === 'VIA_AGREEMENT');
            expect(children.map(({ vertical }) => vertical).sort()).toEqual([
                'accommodation',
                'experience',
                'venue'
            ]);
            for (const child of children)
                expect(child).toMatchObject({
                    agreementId: agreement.agreementId,
                    price: null,
                    nextAmountMinor: null,
                    addonsNextAmountMinor: 0,
                    annualMinor: 0
                });
            const payer = list.items.find((item) => item.subscriptionId === agreement.payerId);
            expect(payer).toMatchObject({
                vertical: null,
                situation: 'PAYING',
                agreementId: agreement.agreementId,
                nextAmountMinor: AMOUNT
            });
            const other = list.items.find((item) => item.subscriptionId === standaloneId);
            expect(other).toMatchObject({ situation: 'PAYING', agreementId: null });
            expect(list.unpricedCount).toBe(0);
            expect(summary).toMatchObject({
                distinctPayingCustomers: 2,
                unpricedCount: 0,
                unfinishedSignups: 0,
                bySituation: { PAYING: 2, VIA_AGREEMENT: 3, PRICE_UNKNOWN: 0 }
            });
        });
    });

    it('prefers the agreement over an old cancelled title of the same vertical', async () => {
        await alone({}, async ({ tx, agreement }) => {
            const old = await seedInsightsPrincipal(tx, { status: 'CANCELLED' });
            await tx
                .update(subscriptions)
                .set({ userId: agreement.userId })
                .where(eq(subscriptions.id, old.id));

            const population = await readSubscriberPopulation({ executor: tx }, { clock });

            expect(
                population.rows
                    .filter(
                        (row) => row.userId === agreement.userId && row.vertical === 'accommodation'
                    )
                    .map(({ situation }) => situation)
            ).toEqual(['VIA_AGREEMENT']);
        });
    });

    it('adds the agreement once to the monthly revenue, in no vertical', async () => {
        await alone({}, async ({ tx }) => {
            const mrr = await readBusinessMrr({ actor }, { clock, executor: tx });

            expect(mrr.total).toMatchObject({ mrrMinor: AMOUNT + STANDALONE, subscriptions: 2 });
            expect(mrr.byKind).toEqual({
                principal: { mrrMinor: STANDALONE, subscriptions: 1 },
                addon: { mrrMinor: 0, subscriptions: 0 },
                agreement: { mrrMinor: AMOUNT, subscriptions: 1 }
            });
            expect(mrr.byVertical).toEqual([
                { vertical: 'accommodation', mrrMinor: STANDALONE, subscriptions: 1 }
            ]);
            expect(mrr.unpricedCount).toBe(0);
            expect(mrr.customers).toBe(2);
        });
    });

    it('projects the payer only and counts no child without a date', async () => {
        await alone({}, async ({ tx, agreement, standaloneId }) => {
            const next = new Date('2027-01-05T12:00:00.000Z');
            for (const id of [agreement.payerId, standaloneId])
                await tx
                    .update(subscriptions)
                    .set({ nextChargeAt: next })
                    .where(eq(subscriptions.id, id));

            const projection = await readChargeProjection({ actor, executor: tx }, { clock });

            expect(projection.unscheduledCount).toBe(0);
            expect(projection.unpricedCount).toBe(0);
            expect(projection.months.find(({ month }) => month === '2027-01')).toMatchObject({
                amountMinor: AMOUNT + STANDALONE,
                charges: 2
            });
        });
    });

    it('lists a suspended agreement as one unpaid row, its payer', async () => {
        await alone({ state: 'SUSPENDED' }, async ({ tx, agreement }) => {
            const unpaid = await listUnpaid({ actor }, { clock, executor: tx });
            const population = await readSubscriberPopulation({ executor: tx }, { clock });

            expect(unpaid.total).toBe(1);
            expect(unpaid.items[0]).toMatchObject({
                id: agreement.payerId,
                vertical: null,
                amountMinor: AMOUNT
            });
            expect(population.rows.filter(({ situation }) => situation === 'UNPAID')).toHaveLength(
                1
            );
            const children = population.rows.filter(
                ({ situation }) => situation === 'VIA_AGREEMENT'
            );
            expect(children).toHaveLength(3);
            // A child that is not being charged still names the agreement that covers it.
            for (const child of children) expect(child.agreementId).toBe(agreement.agreementId);
        });
    });

    it('gives a closed agreement one loss, and no signup or loss to its children', async () => {
        await alone({ state: 'CANCELLED' }, async ({ tx, agreement }) => {
            const population = await readSubscriberPopulation({ executor: tx }, { clock });

            const own = population.rows.filter(({ userId }) => userId === agreement.userId);
            expect(own.map(({ situation, vertical }) => [situation, vertical])).toEqual([
                ['CANCELLED', null]
            ]);
            expect(population.unfinishedSignups).toEqual([]);
        });
    });

    it('counts no signup for the children of an offer nobody authorized yet', async () => {
        await alone({ state: 'PENDING' }, async ({ tx, agreement }) => {
            const population = await readSubscriberPopulation({ executor: tx }, { clock });

            expect(
                population.unfinishedSignups.map(({ subscriptionId }) => subscriptionId)
            ).toEqual([agreement.payerId]);
        });
    });

    it('keeps missing agreement terms unknown, never zero', async () => {
        await alone({}, async ({ tx, agreement }) => {
            await tx
                .update(agreementVersions)
                .set({ status: 'SUPERSEDED', closedAt: agreementFixtureNow })
                .where(eq(agreementVersions.id, agreement.versionId));
            const ports = { clock, executor: tx };
            const ids = [agreement.payerId, ...agreement.childIds];

            const prices = await priceSubscriptions({
                rows: await rowsOf(tx, ids),
                executor: tx
            });
            const mrr = await readBusinessMrr({ actor }, ports);
            const summary = await summarizeSubscribers({ actor }, ports);

            expect(prices.get(agreement.payerId)?.kind).toBe('UNPRICED');
            for (const id of agreement.childIds) expect(prices.get(id)?.kind).toBe('INCLUDED');
            expect(mrr.unpricedCount).toBe(1);
            expect(mrr.total.mrrMinor).toBe(STANDALONE);
            expect(summary.unpricedCount).toBe(1);
            expect(summary.bySituation).toMatchObject({ PRICE_UNKNOWN: 1, VIA_AGREEMENT: 3 });
        });
    });
});
