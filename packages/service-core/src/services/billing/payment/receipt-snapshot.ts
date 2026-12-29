/**
 * HOS-2687: builds the frozen data snapshot a receipt carries.
 *
 * The snapshot is taken in the SAME transaction that issues the receipt, from
 * the rows as they are at that moment: the billing option in force when the
 * charge was made (a late credit is judged by the plan it was made on, through
 * {@link readChargeAnchorAt}), the promos that spent a charge on this payment
 * (the per-charge ledger), and the covered period just written. Later plan
 * changes rewrite `subscription.plan_version_id` / `billing_option_id` in
 * place; a snapshot taken here does not move with them.
 *
 * ---
 * ONLY WHAT IS PROVABLE
 *
 * - The money part (`amounts`) is stored only when it is exact: the list price
 *   composed with the applied promos must equal what was charged, to the
 *   centavo. Otherwise (a provider floor, a proration, a charge the promo
 *   policy did not recognise) it is left out and the receipt prints the paid
 *   amount alone, as before.
 * - A manual installment stores no amount. Its total is the price of the billing
 *   option in force for the installment's period (`INSTALLMENT_PRICE`), and only
 *   when no promo was in force then: manual payers cannot redeem one, and with
 *   one in force the paid amount cannot be proven.
 * - The listing or business is never recorded: a subscription covers a whole
 *   vertical of an account and names no listing.
 * - An agreement (`ACUERDO`, HOS-3558) has no plan: its snapshot carries the trade
 *   name, the lines and the cycle of the payer's version. A card payment carries the
 *   version's amount under the same rule: only when it equals what was charged. A manual
 *   installment carries the amount of the version in force at its period start
 *   (`INSTALLMENT_PRICE`, HOS-3411). Agreements take no promo.
 * - Otherwise only PRINCIPAL subscriptions get a snapshot. An add-on is anchored to its
 *   product at purchase and does not drift; a COMPLEMENTO or a LAPIDA has no
 *   plan anchor to freeze.
 *
 * ---
 * FAILURE NEVER BLOCKS THE PAYMENT
 *
 * {@link takeReceiptSnapshot} runs the build inside a SAVEPOINT and turns any
 * failure (a read error, an invalid shape) into a logged `null`. Crediting a
 * payment the provider already charged matters more than a receipt's
 * breakdown; a `null` snapshot prints exactly as a pre-HOS-2687 receipt.
 *
 * @module services/billing/payment/receipt-snapshot
 */

import {
    and,
    asc,
    billingOptions,
    type DrizzleClient,
    eq,
    plans,
    planVersions,
    promoCodes,
    promoRedemptionCharges,
    promoRedemptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    BILLING_CYCLE_MONTHS,
    BILLING_CYCLES,
    type BillingCycle,
    type ReceiptSnapshot,
    type ReceiptSnapshotAmounts,
    ReceiptSnapshotSchema
} from '@repo/schemas';
import { agreementPeriodEnd } from '../agreement/manual-agreement-calendar.ts';
import { readAgreementAmount } from '../agreement/read-agreement-amount.ts';
import { readAgreementReceiptLines } from '../agreement/read-agreement-receipt-lines.ts';
import { resolvePlanDisplayName } from '../plan-display-name.js';
import { readPromosInForceAt } from '../promo/live-promos.js';
import { readChargeAnchorAt } from '../promo/promo-charge-policy.js';
import {
    allocatePromoDiscountLines,
    type PromoDiscountLineInput
} from '../promo/promo-discount-lines.js';
import { billingPeriodEnd } from '../subscription/billing-period-end.js';

const logger = createLogger('receipt-snapshot');

/** The subscription columns a snapshot reads. */
export interface ReceiptSnapshotSubscription {
    readonly id: string;
    readonly class: string;
    readonly vertical: string | null;
    readonly planVersionId: string | null;
    readonly billingOptionId: string | null;
    /** The version an agreement payer is anchored to; `null` for every other class. */
    readonly agreementVersionId: string | null;
}

/** The billing option and plan in force at one instant. */
interface PlanAt {
    readonly option: { readonly amount: number; readonly currency: string };
    readonly cycle: BillingCycle | null;
    readonly plan: ReceiptSnapshot['plan'];
}

function isBillingCycle(value: string): value is BillingCycle {
    return (BILLING_CYCLES as readonly string[]).includes(value);
}

/** The anchored option and plan of a PRINCIPAL subscription at `at`, or `null`. */
async function readPlanAt(input: {
    readonly tx: DrizzleClient;
    readonly subscription: ReceiptSnapshotSubscription;
    readonly at: Date;
}): Promise<PlanAt | null> {
    const { tx, subscription } = input;
    if (subscription.class !== 'PRINCIPAL') return null;
    if (!subscription.planVersionId || !subscription.billingOptionId) return null;
    const anchor = await readChargeAnchorAt({
        subscriptionId: subscription.id,
        current: {
            planVersionId: subscription.planVersionId,
            billingOptionId: subscription.billingOptionId
        },
        at: input.at,
        tx
    });
    const [row] = await tx
        .select({
            amount: billingOptions.amount,
            currency: billingOptions.currency,
            cycle: billingOptions.cycle,
            planVersionId: planVersions.id,
            slug: plans.slug,
            name: plans.name
        })
        .from(billingOptions)
        .innerJoin(planVersions, eq(planVersions.id, billingOptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(
                eq(billingOptions.id, anchor.billingOptionId),
                eq(billingOptions.planVersionId, anchor.planVersionId)
            )
        )
        .limit(1);
    if (!row) return null;
    return {
        option: { amount: row.amount, currency: row.currency },
        cycle: isBillingCycle(row.cycle) ? row.cycle : null,
        plan: {
            planVersionId: row.planVersionId,
            slug: row.slug,
            name: await resolvePlanDisplayName({
                vertical: subscription.vertical,
                plan: { slug: row.slug, name: row.name }
            })
        }
    };
}

/** `{start, end}` of one cycle from `start`, or `null` without a known cycle. */
function periodOf(input: {
    readonly start: Date | null;
    readonly cycle: BillingCycle | null;
}): ReceiptSnapshot['period'] {
    if (!input.start || !input.cycle) return null;
    const { periodEnd } = billingPeriodEnd({
        periodStart: input.start,
        everyMonths: BILLING_CYCLE_MONTHS[input.cycle]
    });
    return { start: input.start.toISOString(), end: periodEnd.toISOString() };
}

/** The period an agreement payer's payment covers, from the version's calendar (D29). */
function agreementPeriodOf(input: {
    readonly start: Date;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly cycleMonths: number;
}): NonNullable<ReceiptSnapshot['period']> {
    const { periodEnd } = agreementPeriodEnd({
        paymentMethod: input.paymentMethod,
        cycleMonths: input.cycleMonths,
        periodStart: input.start
    });
    return { start: input.start.toISOString(), end: periodEnd.toISOString() };
}

/** The discount promos that spent a charge on this payment, in redemption order. */
async function readAppliedPromos(input: {
    readonly tx: DrizzleClient;
    readonly paymentId: string;
}): Promise<readonly PromoDiscountLineInput[] | null> {
    const rows = await input.tx
        .select({
            code: promoCodes.code,
            discountKind: promoCodes.discountKind,
            value: promoCodes.value
        })
        .from(promoRedemptionCharges)
        .innerJoin(promoRedemptions, eq(promoRedemptions.id, promoRedemptionCharges.redemptionId))
        .innerJoin(promoCodes, eq(promoCodes.id, promoRedemptions.promoCodeId))
        .where(eq(promoRedemptionCharges.paymentId, input.paymentId))
        .orderBy(asc(promoRedemptions.redeemedAt), asc(promoRedemptions.id));
    const promos: PromoDiscountLineInput[] = [];
    for (const row of rows) {
        if (
            (row.discountKind !== 'PERCENTAGE' && row.discountKind !== 'FIXED') ||
            row.value === null
        )
            return null;
        promos.push({ code: row.code, discountKind: row.discountKind, value: row.value });
    }
    return promos;
}

/**
 * Pure: the money part of a charged payment, or `null` when the list price
 * composed with the applied promos does not reproduce the charged amount.
 *
 * @param input.listAmountMinor - Price of the billing option in force at charge time.
 * @param input.listCurrency - Currency of that option.
 * @param input.promos - Promos that spent a charge on the payment, in redemption order.
 * @param input.chargedMinor - `payment.amount`.
 * @param input.chargedCurrency - `payment.currency`.
 */
export function chargedReceiptAmounts(input: {
    readonly listAmountMinor: number;
    readonly listCurrency: string;
    readonly promos: readonly PromoDiscountLineInput[];
    readonly chargedMinor: number;
    readonly chargedCurrency: string;
}): ReceiptSnapshotAmounts | null {
    if (input.listCurrency !== input.chargedCurrency) return null;
    const allocation = allocatePromoDiscountLines({
        listAmountMinor: input.listAmountMinor,
        promos: input.promos
    });
    if (allocation.totalMinor !== input.chargedMinor) return null;
    return {
        currency: input.chargedCurrency,
        subtotalMinor: input.listAmountMinor,
        discounts: allocation.lines.map((line) => ({ ...line })),
        totalMinor: allocation.totalMinor,
        totalSource: 'CHARGED'
    };
}

/**
 * Snapshot of a payment of an agreement, for both methods: the trade name, the lines and the cycle
 * of the payer's version, and the money the caller proved. The names are frozen here: renaming a
 * plan or an add-on later never moves a receipt already issued.
 */
async function buildAgreementSnapshot(input: {
    readonly tx: DrizzleClient;
    readonly subscription: ReceiptSnapshotSubscription;
    readonly amounts: ReceiptSnapshotAmounts | null;
    /** Start of the period the payment covers; `null` when it covers none. */
    readonly periodStart: Date | null;
}): Promise<ReceiptSnapshot | null> {
    const { tx, subscription, amounts, periodStart } = input;
    if (!subscription.agreementVersionId) return null;
    const terms = await readAgreementReceiptLines({
        tx,
        agreementVersionId: subscription.agreementVersionId
    });
    if (!terms) return null;
    return {
        schemaVersion: 1,
        amounts,
        plan: null,
        vertical: null,
        cycle: terms.cycle,
        period: periodStart
            ? agreementPeriodOf({
                  start: periodStart,
                  paymentMethod: terms.paymentMethod,
                  cycleMonths: BILLING_CYCLE_MONTHS[terms.cycle]
              })
            : null,
        agreement: terms.agreement
    };
}

/** The amount in force at `at`, which a later decrease never moves, or `null` without a single one. */
async function readAgreementPriceAt(input: {
    readonly tx: DrizzleClient;
    readonly subscription: ReceiptSnapshotSubscription;
    readonly at: Date;
}): Promise<{ readonly amountMinor: number; readonly currency: string } | null> {
    const price = await readAgreementAmount({
        tx: input.tx,
        payerSubscriptionId: input.subscription.id,
        purpose: { kind: 'PERIOD', chargeCreatedAt: input.at }
    });
    return price.kind === 'COMPARABLE' ? price : null;
}

/** Snapshot of a card payment of an agreement: its money only when the version proves the charge. */
async function buildAgreementChargedSnapshot(input: {
    readonly tx: DrizzleClient;
    readonly payment: { readonly id: string; readonly amount: number; readonly currency: string };
    readonly subscription: ReceiptSnapshotSubscription;
    readonly chargeCreatedAt: Date;
    readonly coverageWritten: boolean;
}): Promise<ReceiptSnapshot | null> {
    const { tx, payment, subscription, chargeCreatedAt } = input;
    const price = await readAgreementPriceAt({ tx, subscription, at: chargeCreatedAt });
    const amounts = price
        ? chargedReceiptAmounts({
              listAmountMinor: price.amountMinor,
              listCurrency: price.currency,
              promos: [],
              chargedMinor: payment.amount,
              chargedCurrency: payment.currency
          })
        : null;
    if (!amounts)
        logger.info(
            { paymentId: payment.id },
            'Receipt snapshot left the amounts out: the agreement version does not prove the charge'
        );
    return buildAgreementSnapshot({
        tx,
        subscription,
        amounts,
        periodStart: input.coverageWritten ? chargeCreatedAt : null
    });
}

/** The money of a manual installment: it stores no amount, so it is the price it was owed at. */
function installmentAmounts(price: {
    readonly amountMinor: number;
    readonly currency: string;
}): ReceiptSnapshotAmounts {
    return {
        currency: price.currency,
        subtotalMinor: price.amountMinor,
        discounts: [],
        totalMinor: price.amountMinor,
        totalSource: 'INSTALLMENT_PRICE'
    };
}

/**
 * Snapshot of an automatic (Mercado Pago) payment of a PRINCIPAL subscription or of an
 * agreement payer. Call it after the payment's promo ledger rows and covered period were written.
 *
 * @param input.tx - The crediting transaction (or a savepoint of it).
 * @param input.payment - The credited payment.
 * @param input.subscription - Its subscription, as locked by the credit.
 * @param input.chargeCreatedAt - The provider's charge instant.
 * @param input.coverageWritten - Whether this payment opened a covered period.
 * @returns The snapshot, or `null` when the payment has no plan to freeze.
 */
export async function buildChargedReceiptSnapshot(input: {
    readonly tx: DrizzleClient;
    readonly payment: {
        readonly id: string;
        readonly amount: number;
        readonly currency: string;
        readonly addonInstanceId: string | null;
    };
    readonly subscription: ReceiptSnapshotSubscription | undefined;
    readonly chargeCreatedAt: Date;
    readonly coverageWritten: boolean;
}): Promise<ReceiptSnapshot | null> {
    const { tx, payment, subscription } = input;
    if (!subscription || payment.addonInstanceId) return null;
    if (subscription.class === 'ACUERDO')
        return buildAgreementChargedSnapshot({ ...input, subscription });
    const planAt = await readPlanAt({ tx, subscription, at: input.chargeCreatedAt });
    if (!planAt) return null;
    const promos = await readAppliedPromos({ tx, paymentId: payment.id });
    const amounts = promos
        ? chargedReceiptAmounts({
              listAmountMinor: planAt.option.amount,
              listCurrency: planAt.option.currency,
              promos,
              chargedMinor: payment.amount,
              chargedCurrency: payment.currency
          })
        : null;
    if (!promos)
        logger.warn(
            { paymentId: payment.id },
            'Receipt snapshot left the amounts out: a promo this charge spent has no usable discount'
        );
    else if (!amounts)
        logger.info(
            { paymentId: payment.id },
            'Receipt snapshot left the amounts out: list price and promos do not reproduce the charge'
        );
    return {
        schemaVersion: 1,
        amounts,
        plan: planAt.plan,
        vertical: subscription.vertical,
        cycle: planAt.cycle,
        period: periodOf({
            start: input.coverageWritten ? input.chargeCreatedAt : null,
            cycle: planAt.cycle
        })
    };
}

/**
 * Snapshot of a manual installment (MP1 and the late MP4) of a PRINCIPAL subscription or of an
 * agreement payer.
 *
 * @param input.tx - The registering transaction (or a savepoint of it).
 * @param input.subscription - The installment's subscription.
 * @param input.priceAt - The installment's original period start: the price owed then.
 * @param input.periodStart - The period the registration covers (re-imputed or not).
 * @returns The snapshot, or `null` when the subscription has no plan to freeze.
 */
export async function buildManualReceiptSnapshot(input: {
    readonly tx: DrizzleClient;
    readonly subscription: ReceiptSnapshotSubscription;
    readonly priceAt: Date;
    readonly periodStart: Date;
}): Promise<ReceiptSnapshot | null> {
    const { tx, subscription } = input;
    if (subscription.class === 'ACUERDO') {
        const price = await readAgreementPriceAt({ tx, subscription, at: input.priceAt });
        if (!price)
            logger.warn(
                { subscriptionId: subscription.id },
                'Receipt snapshot left the amounts out: no agreement version prices the installment'
            );
        return buildAgreementSnapshot({
            tx,
            subscription,
            amounts: price ? installmentAmounts(price) : null,
            periodStart: input.periodStart
        });
    }
    const planAt = await readPlanAt({ tx, subscription, at: input.priceAt });
    if (!planAt) return null;
    const promosInForce = await readPromosInForceAt({
        subscriptionId: subscription.id,
        at: input.priceAt,
        executor: tx
    });
    const amounts: ReceiptSnapshotAmounts | null =
        promosInForce.length === 0
            ? installmentAmounts({
                  amountMinor: planAt.option.amount,
                  currency: planAt.option.currency
              })
            : null;
    return {
        schemaVersion: 1,
        amounts,
        plan: planAt.plan,
        vertical: subscription.vertical,
        cycle: planAt.cycle,
        period: periodOf({ start: input.periodStart, cycle: planAt.cycle })
    };
}

/**
 * Runs a snapshot build inside a SAVEPOINT and validates its shape. Any failure
 * is logged and becomes `null`, so a broken snapshot never rolls back the
 * payment it describes (see the module header).
 *
 * @param input.tx - The transaction the receipt is issued in.
 * @param input.context - Ids to log on failure.
 * @param input.build - The builder, given the savepoint.
 */
export async function takeReceiptSnapshot(input: {
    readonly tx: DrizzleClient;
    readonly context: Readonly<Record<string, string>>;
    readonly build: (savepoint: DrizzleClient) => Promise<ReceiptSnapshot | null>;
}): Promise<ReceiptSnapshot | null> {
    let built: ReceiptSnapshot | null;
    try {
        built = await input.tx.transaction(async (savepoint) => input.build(savepoint));
    } catch (error) {
        logger.error({ ...input.context, error }, 'Receipt snapshot could not be built');
        return null;
    }
    if (built === null) return null;
    const parsed = ReceiptSnapshotSchema.safeParse(built);
    if (!parsed.success) {
        logger.error(
            { ...input.context, issues: parsed.error.issues },
            'Receipt snapshot failed validation'
        );
        return null;
    }
    return parsed.data;
}
