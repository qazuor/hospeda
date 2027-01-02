import {
    addonInstances,
    addonProducts,
    and,
    billingOptions,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    planMigrationSubscriptions,
    type SelectSubscription,
    subscriptionScheduledChanges
} from '@repo/db';
import { BILLING_CYCLE_MONTHS, type BillingCycle, BillingCycleSchema } from '@repo/schemas';
import { type LivePromo, readLivePromosBatch } from '../promo/live-promos.js';
import { composePromoAmount } from '../promo/promo-composition.js';
import { createCutExpectedAmountPolicy } from '../reconciliation/sweep/comparisons/expected-amount.js';
import { type AgreementRowFacts, readAgreementRowFacts } from './price-agreements.js';

/** The subscription columns pricing reads. Class and method stay open strings on purpose. */
export type MoneySubscription = Pick<
    SelectSubscription,
    'id' | 'class' | 'paymentMethod' | 'planVersionId' | 'billingOptionId'
>;

/** Why a subscription has no known price. */
export type UnpricedReason = 'NO_ANCHOR' | 'NO_ADDON_INSTANCE' | 'UNKNOWN_KIND' | 'CURRENCY';

/** What a subscription is charged next time, or why that is not known. Amounts in centavos. */
export type SubscriptionPrice =
    | {
          readonly kind: 'PRICED';
          readonly source: 'PLAN' | 'ADDON' | 'AGREEMENT';
          /** Set when the amount is an agreement's, which its payer carries. */
          readonly agreementId?: string;
          /** The next charge, with every live promo that still applies to it. */
          readonly amountMinor: number;
          /** The same charge without any promo. */
          readonly listAmountMinor: number;
          readonly currency: 'ARS';
          readonly cycle: BillingCycle;
          readonly everyMonths: (typeof BILLING_CYCLE_MONTHS)[BillingCycle];
          readonly promos: readonly LivePromo[];
          /** The charge once the promos with a limited number of charges run out. */
          readonly amountWithoutTemporaryPromosMinor: number;
      }
    /** An agreement child: its payer is charged for it, so it adds nothing and is not unknown. */
    | { readonly kind: 'INCLUDED'; readonly agreementId: string }
    | {
          readonly kind: 'UNPRICED';
          readonly reason: UnpricedReason;
          readonly agreementId?: string;
      };

/** Payment methods whose charges this code knows how to price. */
const PRICED_PAYMENT_METHODS: ReadonlySet<string | null> = new Set(['CARD', 'MANUAL']);

const unpriced = (reason: UnpricedReason): SubscriptionPrice => ({ kind: 'UNPRICED', reason });

function priced(input: {
    readonly source: 'PLAN' | 'ADDON' | 'AGREEMENT';
    readonly listAmountMinor: number;
    readonly currency: string;
    readonly cycle: string | null;
    readonly promos: readonly LivePromo[];
}): SubscriptionPrice {
    const { source, listAmountMinor, promos } = input;
    if (input.currency !== 'ARS') return unpriced('CURRENCY');
    const cycle = BillingCycleSchema.safeParse(input.cycle);
    if (!cycle.success) return unpriced(source === 'ADDON' ? 'NO_ADDON_INSTANCE' : 'NO_ANCHOR');
    return {
        kind: 'PRICED',
        source,
        amountMinor: composePromoAmount({ listAmountMinor, promos }).amountMinor,
        listAmountMinor,
        currency: 'ARS',
        cycle: cycle.data,
        everyMonths: BILLING_CYCLE_MONTHS[cycle.data],
        promos,
        amountWithoutTemporaryPromosMinor: composePromoAmount({
            listAmountMinor,
            promos: promos.filter((promo) => promo.remainingCharges === null)
        }).amountMinor
    };
}

/** The price of an agreement row: the payer's amount, or nothing of its own for a child. */
function agreementPrice(input: {
    readonly payer: boolean;
    readonly facts: AgreementRowFacts;
}): SubscriptionPrice {
    const { agreementId, terms } = input.facts;
    if (!terms) return { kind: 'UNPRICED', reason: 'NO_ANCHOR', agreementId };
    const price = priced({
        source: 'AGREEMENT',
        listAmountMinor: terms.amountMinor,
        currency: terms.currency,
        cycle: terms.cycle,
        promos: []
    });
    // A child whose payer's terms cannot be read stays unknown, never silently zero.
    if (price.kind !== 'PRICED') return { ...price, agreementId };
    return input.payer ? { ...price, agreementId } : { kind: 'INCLUDED', agreementId };
}

/** Reads the recurring product behind each complement subscription. */
async function readAddonPrices(input: {
    readonly subscriptionIds: readonly string[];
    readonly db: DrizzleClient;
}) {
    if (input.subscriptionIds.length === 0) return [];
    return input.db
        .select({
            subscriptionId: addonInstances.complementSubscriptionId,
            price: addonProducts.price,
            currency: addonProducts.currency,
            cycle: addonProducts.cycle
        })
        .from(addonInstances)
        .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
        .where(inArray(addonInstances.complementSubscriptionId, [...input.subscriptionIds]));
}

/** Reads the subscriptions whose next charge may follow another anchor than today's. */
async function readMovingSubscriptionIds(input: {
    readonly subscriptionIds: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlySet<string>> {
    const ids = [...input.subscriptionIds];
    const changes = await input.db
        .select({ subscriptionId: subscriptionScheduledChanges.subscriptionId })
        .from(subscriptionScheduledChanges)
        .where(inArray(subscriptionScheduledChanges.subscriptionId, ids));
    const migrations = await input.db
        .select({ subscriptionId: planMigrationSubscriptions.subscriptionId })
        .from(planMigrationSubscriptions)
        .where(
            and(
                inArray(planMigrationSubscriptions.subscriptionId, ids),
                eq(planMigrationSubscriptions.status, 'PENDIENTE')
            )
        );
    return new Set([...changes, ...migrations].map((row) => row.subscriptionId));
}

/**
 * HOS-3714 (AC-F7a-1.1/1.2/1.3): what each subscription will be charged next time, for many
 * subscriptions with a fixed number of queries. It only reads.
 *
 * The amount is the one `expectedAmount` gives for `AUTHORIZATION`. A subscription with no
 * scheduled change and no pending plan migration is priced from its anchored option and live
 * promos, which is all that policy does for it; the few others go through the policy itself.
 * The provider's minimum amount is not applied, because the policy does not apply it either.
 *
 * An agreement payer is priced from its version in force; a child of an agreement comes back
 * `INCLUDED`, which every total must neither add up nor count as unknown.
 *
 * Classes and payment methods are an allow list: anything else comes back `UNPRICED` instead of
 * adding a wrong amount. Every total built on this must report how many rows were left out.
 *
 * @param input - The subscriptions to price and an optional transaction.
 * @returns One entry per subscription id, always.
 */
export async function priceSubscriptions(input: {
    readonly rows: readonly MoneySubscription[];
    readonly executor?: DrizzleClient;
}): Promise<ReadonlyMap<string, SubscriptionPrice>> {
    const { rows, executor } = input;
    const prices = new Map<string, SubscriptionPrice>();
    const principals: Array<
        MoneySubscription & { readonly billingOptionId: string; readonly planVersionId: string }
    > = [];
    const complementIds: string[] = [];
    const agreementRows: Array<{ readonly id: string; readonly payer: boolean }> = [];
    for (const row of rows) {
        const { billingOptionId, planVersionId } = row;
        if (row.class === 'PRINCIPAL' && row.paymentMethod === 'AGREEMENT') {
            prices.set(row.id, unpriced('UNKNOWN_KIND'));
            agreementRows.push({ id: row.id, payer: false });
        } else if (row.class === 'ACUERDO' && PRICED_PAYMENT_METHODS.has(row.paymentMethod)) {
            prices.set(row.id, unpriced('UNKNOWN_KIND'));
            agreementRows.push({ id: row.id, payer: true });
        } else if (!PRICED_PAYMENT_METHODS.has(row.paymentMethod)) {
            prices.set(row.id, unpriced('UNKNOWN_KIND'));
        } else if (row.class === 'COMPLEMENTO') {
            prices.set(row.id, unpriced('NO_ADDON_INSTANCE'));
            complementIds.push(row.id);
        } else if (row.class === 'PRINCIPAL') {
            prices.set(row.id, unpriced('NO_ANCHOR'));
            if (billingOptionId && planVersionId)
                principals.push({ ...row, billingOptionId, planVersionId });
        } else {
            prices.set(row.id, unpriced('UNKNOWN_KIND'));
        }
    }
    if (principals.length === 0 && complementIds.length === 0 && agreementRows.length === 0)
        return prices;

    const db = executor ?? getDb();
    const facts = await readAgreementRowFacts({
        subscriptionIds: agreementRows.map(({ id }) => id),
        db
    });
    for (const { id, payer } of agreementRows) {
        const own = facts.get(id);
        if (own) prices.set(id, agreementPrice({ payer, facts: own }));
    }
    for (const addon of await readAddonPrices({ subscriptionIds: complementIds, db })) {
        if (!addon.subscriptionId) continue;
        prices.set(
            addon.subscriptionId,
            priced({
                source: 'ADDON',
                listAmountMinor: addon.price,
                currency: addon.currency,
                cycle: addon.cycle,
                promos: []
            })
        );
    }
    if (principals.length === 0) return prices;

    const subscriptionIds = principals.map((row) => row.id);
    const moving = await readMovingSubscriptionIds({ subscriptionIds, db });
    const promosBySubscription = await readLivePromosBatch({ subscriptionIds, executor: db });
    const options = await db
        .select()
        .from(billingOptions)
        .where(
            inArray(billingOptions.id, [...new Set(principals.map((row) => row.billingOptionId))])
        );
    const optionsById = new Map(options.map((option) => [option.id, option]));
    const policy = createCutExpectedAmountPolicy({ executor: db });

    for (const row of principals) {
        if (moving.has(row.id)) {
            const expected = await policy.expectedAmountDetail({
                subscription: row,
                purpose: { kind: 'AUTHORIZATION' }
            });
            // Only principals reach this loop: the price of an agreement is its payer's.
            if (expected.kind === 'NOT_COMPARABLE' || expected.source === 'AGREEMENT_VERSION')
                continue;
            prices.set(
                row.id,
                priced({
                    source: 'PLAN',
                    listAmountMinor: expected.option.amount,
                    currency: expected.currency,
                    cycle: expected.option.cycle,
                    promos: expected.promos
                })
            );
            continue;
        }
        const option = optionsById.get(row.billingOptionId);
        if (!option || option.planVersionId !== row.planVersionId) continue;
        prices.set(
            row.id,
            priced({
                source: 'PLAN',
                listAmountMinor: option.amount,
                currency: option.currency,
                cycle: option.cycle,
                promos: promosBySubscription.get(row.id) ?? []
            })
        );
    }
    return prices;
}
