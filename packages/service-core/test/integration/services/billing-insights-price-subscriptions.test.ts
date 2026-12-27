import {
    addonProducts,
    type DrizzleClient,
    eq,
    planMigrationSubscriptions,
    planMigrations,
    type SelectSubscription,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { priceSubscriptions } from '../../../src/services/billing/insights/price-subscriptions.js';
import { recordAmountMutationDecided } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decision.js';
import { createCutExpectedAmountPolicy } from '../../../src/services/billing/reconciliation/sweep/comparisons/expected-amount.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import {
    seedComplement,
    seedOrphanInstance,
    seedOrphanOwner
} from './support/addon-orphan-fixtures.js';
import {
    seedInsightsDestination,
    seedInsightsPrincipal,
    seedInsightsPrincipals,
    seedInsightsPromo
} from './support/insights-fixtures.js';

afterAll(closeServiceTestPool);

const LIST = 1_000_000;
const TARGET = 1_500_000;

/** Queues a plan migration for a subscription, optionally with its S37 decision recorded. */
async function seedMigration(
    tx: DrizzleClient,
    input: {
        readonly subscription: SelectSubscription & {
            readonly userId: string;
            readonly planVersionId: string;
        };
        readonly reason: 'RETIREMENT' | 'PRICE_INCREASE';
        readonly decided: boolean;
    }
): Promise<void> {
    const { subscription } = input;
    const target = await seedInsightsDestination(tx, {
        planVersionId: subscription.planVersionId,
        amountMinor: TARGET
    });
    const [migration] = await tx
        .insert(planMigrations)
        .values({
            vertical: 'accommodation',
            sourcePlanVersionId: subscription.planVersionId,
            targetPlanVersionId: target.planVersionId,
            reason: input.reason,
            announcedAt: new Date('2026-09-01T00:00:00.000Z'),
            noticeDays: 60,
            deadlineVersion: 1,
            signedBy: subscription.userId
        })
        .returning();
    if (!migration) throw new Error('migration missing');
    const [scope] = await tx
        .insert(planMigrationSubscriptions)
        .values({
            planMigrationId: migration.id,
            subscriptionId: subscription.id,
            applicationDate: new Date('2026-12-01T00:00:00.000Z'),
            status: 'PENDIENTE'
        })
        .returning();
    if (!scope) throw new Error('migration scope missing');
    if (!input.decided) return;
    await recordAmountMutationDecided({
        subscriptionId: subscription.id,
        transition: 'S37',
        decidedAt: new Date('2026-11-24T00:00:00.000Z'),
        actor: { type: 'job' },
        correlationId: crypto.randomUUID(),
        changes: [{ field: 'plan_migration_subscription.id', new: scope.id }],
        tx
    });
}

/** Seeds a complement whose recurring product costs `price` every `cycle`. */
async function seedPricedComplement(
    tx: DrizzleClient,
    input: { readonly price: number; readonly cycle: 'monthly' | 'annual' }
): Promise<SelectSubscription> {
    const { userId } = await seedOrphanOwner(tx);
    const { subscriptionId } = await seedComplement(tx, {
        userId,
        vertical: 'accommodation',
        status: 'ACTIVE',
        withLink: false
    });
    const { productId } = await seedOrphanInstance(tx, {
        ownerId: userId,
        scopeType: 'USER',
        compatibleVerticals: ['accommodation'],
        status: 'ACTIVE',
        complementSubscriptionId: subscriptionId,
        cycle: input.cycle
    });
    await tx
        .update(addonProducts)
        .set({ price: input.price })
        .where(eq(addonProducts.id, productId));
    return readSubscription(tx, subscriptionId);
}

async function readSubscription(tx: DrizzleClient, id: string): Promise<SelectSubscription> {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id));
    if (!row) throw new Error('subscription missing');
    return row;
}

describe('AC-F7a-1.1: the batch price is the one the authorization policy gives', () => {
    it('matches expectedAmount row by row for every kind of principal', async () => {
        await withServiceTestTransaction(async (tx) => {
            const plain = await seedInsightsPrincipal(tx, { amountMinor: LIST });
            const manual = await seedInsightsPrincipal(tx, {
                amountMinor: LIST,
                cycle: 'quarterly',
                paymentMethod: 'MANUAL'
            });
            const percentage = await seedInsightsPrincipal(tx, { amountMinor: 999_900 });
            const fixed = await seedInsightsPrincipal(tx, { amountMinor: LIST });
            const both = await seedInsightsPrincipal(tx, { amountMinor: LIST, cycle: 'annual' });
            const exhausted = await seedInsightsPrincipal(tx, { amountMinor: LIST });
            const changing = await seedInsightsPrincipal(tx, { amountMinor: LIST });
            const announced = await seedInsightsPrincipal(tx, { amountMinor: LIST });
            const retired = await seedInsightsPrincipal(tx, { amountMinor: LIST });
            const increased = await seedInsightsPrincipal(tx, { amountMinor: LIST });

            const temporary = {
                discountKind: 'PERCENTAGE',
                value: 15,
                remainingCharges: 2
            } as const;
            const forever = {
                discountKind: 'FIXED',
                value: 10_000,
                remainingCharges: null
            } as const;
            await seedInsightsPromo(tx, { subscription: percentage, ...temporary });
            await seedInsightsPromo(tx, { subscription: fixed, ...forever });
            await seedInsightsPromo(tx, { subscription: both, ...temporary });
            await seedInsightsPromo(tx, { subscription: both, ...forever });
            await seedInsightsPromo(tx, {
                subscription: exhausted,
                ...temporary,
                remainingCharges: 0
            });
            for (const subscription of [changing, announced, retired, increased])
                await seedInsightsPromo(tx, { subscription, ...temporary });
            const target = await seedInsightsDestination(tx, {
                planVersionId: changing.planVersionId,
                amountMinor: TARGET,
                cycle: 'semiannual'
            });
            await tx.insert(subscriptionScheduledChanges).values({
                subscriptionId: changing.id,
                targetPlanVersionId: target.planVersionId,
                targetBillingOptionId: target.billingOptionId,
                effectiveAt: new Date('2027-01-01T00:00:00.000Z')
            });
            await seedMigration(tx, {
                subscription: announced,
                reason: 'RETIREMENT',
                decided: false
            });
            await seedMigration(tx, {
                subscription: retired,
                reason: 'RETIREMENT',
                decided: true
            });
            await seedMigration(tx, {
                subscription: increased,
                reason: 'PRICE_INCREASE',
                decided: true
            });

            const rows = [
                plain,
                manual,
                percentage,
                fixed,
                both,
                exhausted,
                changing,
                announced,
                retired,
                increased
            ];
            const prices = await priceSubscriptions({ rows, executor: tx });

            const policy = createCutExpectedAmountPolicy();
            for (const row of rows) {
                const expected = await policy.expectedAmount({
                    subscription: row,
                    purpose: { kind: 'AUTHORIZATION' },
                    executor: tx
                });
                if (expected.kind !== 'COMPARABLE') throw new Error('policy has no price');
                expect(prices.get(row.id)).toMatchObject({
                    kind: 'PRICED',
                    source: 'PLAN',
                    amountMinor: expected.amountMinor,
                    currency: expected.currency
                });
            }
            // The figures themselves, so parity cannot hold on two equally wrong numbers.
            const shown = (row: { readonly id: string }) => {
                const price = prices.get(row.id);
                if (price?.kind !== 'PRICED') throw new Error('row has no price');
                return [
                    price.amountMinor,
                    price.listAmountMinor,
                    price.amountWithoutTemporaryPromosMinor,
                    price.everyMonths,
                    price.promos.length
                ];
            };
            expect(shown(plain)).toEqual([LIST, LIST, LIST, 1, 0]);
            expect(shown(manual)).toEqual([LIST, LIST, LIST, 3, 0]);
            expect(shown(percentage)).toEqual([849_915, 999_900, 999_900, 1, 1]);
            expect(shown(fixed)).toEqual([990_000, LIST, 990_000, 1, 1]);
            expect(shown(both)).toEqual([840_000, LIST, 990_000, 12, 2]);
            expect(shown(exhausted)).toEqual([LIST, LIST, LIST, 1, 0]);
            expect(shown(changing)).toEqual([TARGET, TARGET, TARGET, 6, 0]);
            expect(shown(announced)).toEqual([850_000, LIST, LIST, 1, 1]);
            expect(shown(retired)).toEqual([TARGET, TARGET, TARGET, 1, 0]);
            expect(shown(increased)).toEqual([1_275_000, TARGET, TARGET, 1, 1]);
        });
    });

    it('prices a complement with the product of its instance', async () => {
        await withServiceTestTransaction(async (tx) => {
            const monthly = await seedPricedComplement(tx, { price: 200_000, cycle: 'monthly' });
            const annual = await seedPricedComplement(tx, { price: 900_000, cycle: 'annual' });

            const prices = await priceSubscriptions({ rows: [monthly, annual], executor: tx });

            const base = { kind: 'PRICED', source: 'ADDON', currency: 'ARS', promos: [] };
            expect(prices.get(monthly.id)).toEqual({
                ...base,
                amountMinor: 200_000,
                listAmountMinor: 200_000,
                amountWithoutTemporaryPromosMinor: 200_000,
                cycle: 'monthly',
                everyMonths: 1
            });
            expect(prices.get(annual.id)).toEqual({
                ...base,
                amountMinor: 900_000,
                listAmountMinor: 900_000,
                amountWithoutTemporaryPromosMinor: 900_000,
                cycle: 'annual',
                everyMonths: 12
            });
        });
    });
});

describe('AC-F7a-1.2: a row with no known price says so', () => {
    it('returns UNPRICED with its reason next to priced rows', async () => {
        await withServiceTestTransaction(async (tx) => {
            const known = await seedInsightsPrincipal(tx);
            const other = await seedInsightsPrincipal(tx);
            const { userId } = await seedOrphanOwner(tx);
            const orphan = await seedComplement(tx, {
                userId,
                vertical: 'accommodation',
                status: 'ACTIVE',
                withLink: false
            });
            const unanchored = {
                ...known,
                id: crypto.randomUUID(),
                billingOptionId: null
            };
            // The option exists but belongs to another plan version: the policy refuses it too.
            const mismatched = {
                ...known,
                id: crypto.randomUUID(),
                billingOptionId: other.billingOptionId
            };

            const prices = await priceSubscriptions({
                rows: [
                    known,
                    unanchored,
                    mismatched,
                    await readSubscription(tx, orphan.subscriptionId)
                ],
                executor: tx
            });

            expect(prices.size).toBe(4);
            expect(prices.get(known.id)?.kind).toBe('PRICED');
            expect(prices.get(unanchored.id)).toEqual({ kind: 'UNPRICED', reason: 'NO_ANCHOR' });
            expect(prices.get(mismatched.id)).toEqual({ kind: 'UNPRICED', reason: 'NO_ANCHOR' });
            expect(prices.get(orphan.subscriptionId)).toEqual({
                kind: 'UNPRICED',
                reason: 'NO_ADDON_INSTANCE'
            });
        });
    });
});

describe('AC-F7a-1.3: the number of queries does not grow with the rows', () => {
    it('prices 200 subscriptions with as many queries as one', async () => {
        await withServiceTestTransaction(async (tx) => {
            const first = await seedInsightsPrincipal(tx);
            await seedInsightsPromo(tx, {
                subscription: first,
                discountKind: 'FIXED',
                value: 1_000,
                remainingCharges: 1
            });
            const rows = [
                first,
                ...(await seedInsightsPrincipals(tx, { like: first, count: 199 }))
            ];
            const select = vi.spyOn(tx, 'select');

            await priceSubscriptions({ rows: [first], executor: tx });
            const queriesForOne = select.mock.calls.length;
            select.mockClear();
            const prices = await priceSubscriptions({ rows, executor: tx });

            expect(rows).toHaveLength(200);
            expect([...prices.values()].every((price) => price.kind === 'PRICED')).toBe(true);
            expect(queriesForOne).toBeGreaterThan(0);
            expect(select.mock.calls.length).toBe(queriesForOne);
        });
    });
});
