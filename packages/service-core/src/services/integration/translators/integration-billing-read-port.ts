import type { VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    addonInstances,
    addonProducts,
    addons,
    agreementVersions,
    and,
    asc,
    billingOptions,
    coveredPeriods,
    type DrizzleClient,
    desc,
    eq,
    inArray,
    manualPayments,
    payments,
    plans,
    planVersions,
    reconciliationMarkPayments,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { readAddonFactSnapshot } from '../../billing/addon/addon-fact-emit';
import {
    type AppliedScheduledChange,
    readAnchorInForceAt,
    readAppliedChange
} from '../../billing/reconciliation/sweep/comparisons/applied-change-anchor';
import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import { type IntegrationChain, resolveSubscriptionChain } from './billing-values';
import {
    numberAsOf,
    readCapturedOldAfter,
    readChainRows,
    readMarkOpenedEventPaymentId
} from './integration-billing-read-helpers';

/** The subscription columns the billing translators read (spec 7.4). */
export interface IntegrationSubscriptionRow {
    readonly id: string;
    readonly userId: string | null;
    readonly vertical: string | null;
    readonly class: string;
    readonly paymentMethod: string | null;
    readonly planVersionId: string | null;
    readonly billingOptionId: string | null;
    readonly agreementVersionId: string | null;
}

/** A plan version and billing option pair. */
export interface IntegrationSubscriptionAnchor {
    readonly planVersionId: string;
    readonly billingOptionId: string;
}

/** One applied S38 change: its `effective_at` and its plan migration participant (D-15). */
export type IntegrationAppliedChange = AppliedScheduledChange;

/** A billing option with its plan, as a `PlanRef` is built from it. */
export interface IntegrationPlanOption {
    readonly planId: string;
    readonly planSlug: string;
    readonly planName: string;
    readonly planVersionId: string;
    readonly vertical: string;
    readonly billingOptionId: string;
    readonly cycle: string;
    /** The option's amount AS OF the fact (spec 7.4), never a later price. */
    readonly amount: number;
}

/** The addon a `COMPLEMENTO` subscription sells. */
export interface IntegrationComplementAddon {
    readonly addonInstanceId: string;
    readonly addonId: string;
    readonly slug: string;
    readonly name: string;
    readonly chargeKind: string;
    readonly cycle: string | null;
    /** The addon product's price AS OF the fact (spec 7.4). */
    readonly price: number;
}

/** The terms of an `ACUERDO` payer's anchored version, for the credit's cycle and amount. */
export interface IntegrationAgreementVersionTerms {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly cycle: string;
    readonly amountMinor: number;
    readonly currency: string;
}

/**
 * The provider payment columns the billing translators read. Exactly one of
 * `subscriptionId` / `addonInstanceId` is set (`ck_payment_one_subject`).
 */
export interface IntegrationPaymentRow {
    readonly id: string;
    readonly subscriptionId: string | null;
    readonly addonInstanceId: string | null;
    readonly amount: number;
}

/** The manual payment columns the billing translators read. */
export interface IntegrationManualPaymentRow {
    readonly subscriptionId: string;
    readonly periodStart: Date;
}

/**
 * Who an addon instance belongs to: its owner and, when it can be derived, its vertical
 * (the rules of the add-on analytics facts, `readAddonFactSnapshot`). `vertical` is
 * null only for a `USER` product compatible with several verticals (the
 * purchase stores none of them) or a `LISTING` instance whose listing can no longer be
 * read.
 */
export interface IntegrationAddonInstanceSubject {
    readonly userId: string;
    readonly vertical: string | null;
}

/** A `covered_period` row: one credit (spec 7.5, 7.13). */
export interface IntegrationCredit {
    readonly id: string;
    readonly subscriptionId: string;
    readonly periodStart: Date;
}

/** A provider payment or a manual payment: exactly one is set. */
export interface IntegrationPaymentRef {
    readonly paymentId: string | null;
    readonly manualPaymentId: string | null;
}

/**
 * The billing half of the translators' read port (HOS-2780 PR 3, spec 7.4): chain
 * lookup, plan catalog, billing option amounts, previous credits of a chain, payment
 * amounts and the payments of a chargeback mark. Every method is a read.
 *
 * Methods that take `asOfFactId` return a mutable value (a billing option amount, an
 * addon product price) as it was right after that fact, never a price committed
 * later: see {@link readCapturedOldAfter}.
 */
export interface IntegrationBillingReadPort {
    /** The subscription row, or null when the id matches nothing. */
    readonly readSubscription: (input: {
        readonly subscriptionId: string;
    }) => Promise<IntegrationSubscriptionRow | null>;
    /**
     * The succession chain of a subscription (spec 7.5): its root and every member up
     * to it (the subscription, its predecessors, and successors whose succession
     * closed). See `readChainRows` for why open successors are not members.
     */
    readonly readChain: (input: { readonly subscriptionId: string }) => Promise<IntegrationChain>;
    /** `period_start` of every `covered_period` of these subscriptions, released or not. */
    readonly readCreditedPeriodStarts: (input: {
        readonly subscriptionIds: readonly string[];
    }) => Promise<readonly Date[]>;
    /**
     * The plan version and billing option that governed the subscription at `at`
     * (HOS-2345 `readAnchorInForceAt`, else the current anchor); null for a row with
     * no anchor (a `COMPLEMENTO`).
     */
    readonly readAnchorAt: (input: {
        readonly subscriptionId: string;
        readonly at: Date;
    }) => Promise<IntegrationSubscriptionAnchor | null>;
    /** The billing option with its plan and its amount as of `asOfFactId`. */
    readonly readPlanOption: (input: {
        readonly planVersionId: string;
        readonly billingOptionId: string;
        readonly asOfFactId: number;
    }) => Promise<IntegrationPlanOption | null>;
    /** The addon of a `COMPLEMENTO` subscription, its price as of `asOfFactId`. */
    readonly readComplementAddon: (input: {
        readonly subscriptionId: string;
        readonly asOfFactId: number;
    }) => Promise<IntegrationComplementAddon | null>;
    /** The terms of an `ACUERDO` payer's anchored version, or null when missing. */
    readonly readAgreementVersionTerms: (input: {
        readonly subscriptionId: string;
    }) => Promise<IntegrationAgreementVersionTerms | null>;
    /** The provider payment, or null when the id matches nothing. */
    readonly readPayment: (input: {
        readonly paymentId: string;
    }) => Promise<IntegrationPaymentRow | null>;
    /** The subscription and period of a manual payment, or null when the id matches nothing. */
    readonly readManualPayment: (input: {
        readonly manualPaymentId: string;
    }) => Promise<IntegrationManualPaymentRow | null>;
    /** The owner and vertical of an addon instance, or null when the id matches nothing. */
    readonly readAddonInstanceSubject: (input: {
        readonly addonInstanceId: string;
    }) => Promise<IntegrationAddonInstanceSubject | null>;
    /**
     * The credit of a payment (spec 7.13): the `covered_period` whose `payment_id` /
     * `manual_payment_id` is this payment, open or released; the latest credited when
     * there are several. Null when the payment never had one.
     */
    readonly readCreditOfPayment: (
        input: IntegrationPaymentRef
    ) => Promise<IntegrationCredit | null>;
    /** The reason of a reconciliation mark, or null when the id matches nothing. */
    readonly readMarkReason: (input: { readonly markId: string }) => Promise<string | null>;
    /**
     * Every payment hung on a reconciliation mark (`reconciliation_mark_payment`), in
     * hanging order. An open mark ACCUMULATES one row per further payment of the same
     * reason (`openReconciliationMark`), so a `CONTRACARGO` mark carries one row per
     * charged-back payment.
     */
    readonly readMarkPayments: (input: {
        readonly markId: string;
    }) => Promise<readonly IntegrationPaymentRef[]>;
    /**
     * The provider payment a mark's opening event names (`payment.id`), or null. Only
     * the one-time addon chargeback (`markAddonPaymentChargeback`, HOS-2391) needs it:
     * it hangs no payment. See `readMarkOpenedEventPaymentId`.
     */
    readonly readMarkOpenedPayment: (input: {
        readonly markId: string;
    }) => Promise<IntegrationPaymentRef | null>;
    /**
     * The S38 change onto this pair applied by the fact's own transaction (D-16): when
     * it took effect (its recorded `effective_at`) and the plan migration participant
     * that queued it, null for a subscriber's change or an event written before D-15.
     * The event is the one whose recorded `txid` equals `factTxid`; failing that, the
     * only event to the pair written before D-16 (no `txid`). Null when no S38 event
     * explains the fact. Throws `IntegrationFactUndecidedError`
     * (`APPLIED_CHANGE_AMBIGUOUS`) when several events could and nothing tells them
     * apart (see `selectAppliedChange`).
     */
    readonly readAppliedChange: (input: {
        readonly subscriptionId: string;
        readonly planVersionId: string;
        readonly billingOptionId: string;
        readonly factTxid: string;
    }) => Promise<IntegrationAppliedChange | null>;
    /** The direction of a plan change, by the verticals' own verdict (`changeDirection`). */
    readonly readChangeDirection: (input: {
        readonly fromPlanVersionId: string;
        readonly toPlanVersionId: string;
    }) => Promise<'upgrade' | 'downgrade'>;
}

/** The billing reads injected by the composition root (`apps/api`). */
export interface IntegrationBillingDeps {
    /**
     * The verticals' `changeDirection` (`createPlanCatalogInverse`). Required to
     * translate a plan change: without it such a fact fails and waits for a requeue.
     * A cycle-only change of the same plan (`cycle_change`) and a change applied by a
     * plan migration (`plan_migration`, D-15) never consult it.
     */
    readonly changeDirection?: VerticalsForBilling['changeDirection'];
    /**
     * The verticals' listing reader (`ficha`), used only to derive the vertical of a
     * `LISTING` addon instance whose payment is refunded or charged back (spec 7.13).
     * It reads through its own pool connection, like `changeDirection`. Absent → such
     * an instance's vertical reads as null.
     */
    readonly listing?: VerticalsForBilling['listing'];
}

/**
 * Builds the production billing read port bound to one fact's savepoint (`tx`).
 *
 * @param input - `{ tx, deps }`: the savepoint and the injected `changeDirection`.
 * @returns The billing read port.
 */
export function createIntegrationBillingReadPort(input: {
    readonly tx: DrizzleClient;
    readonly deps?: IntegrationBillingDeps;
}): IntegrationBillingReadPort {
    const { tx, deps } = input;
    const readSubscription: IntegrationBillingReadPort['readSubscription'] = async ({
        subscriptionId
    }) => {
        const [row] = await tx
            .select({
                id: subscriptions.id,
                userId: subscriptions.userId,
                vertical: subscriptions.vertical,
                class: subscriptions.class,
                paymentMethod: subscriptions.paymentMethod,
                planVersionId: subscriptions.planVersionId,
                billingOptionId: subscriptions.billingOptionId,
                agreementVersionId: subscriptions.agreementVersionId
            })
            .from(subscriptions)
            .where(eq(subscriptions.id, subscriptionId))
            .limit(1);
        return row ?? null;
    };
    return {
        readSubscription,
        readChain: async ({ subscriptionId }) =>
            resolveSubscriptionChain({
                startId: subscriptionId,
                rows: await readChainRows({ tx, subscriptionId })
            }),
        readCreditedPeriodStarts: async ({ subscriptionIds }) => {
            if (subscriptionIds.length === 0) return [];
            const rows = await tx
                .selectDistinct({ periodStart: coveredPeriods.periodStart })
                .from(coveredPeriods)
                .where(inArray(coveredPeriods.subscriptionId, [...subscriptionIds]));
            return rows.map((row) => row.periodStart);
        },
        readAnchorAt: async ({ subscriptionId, at }) => {
            // Live anchor first, events second: an S38 committing in between is then
            // seen in the events (it writes its event in the same transaction).
            const live = await readSubscription({ subscriptionId });
            const inForce = await readAnchorInForceAt({ subscriptionId, at, executor: tx });
            if (inForce) return inForce;
            return live?.planVersionId && live.billingOptionId
                ? { planVersionId: live.planVersionId, billingOptionId: live.billingOptionId }
                : null;
        },
        readPlanOption: async ({ planVersionId, billingOptionId, asOfFactId }) => {
            const [row] = await tx
                .select({
                    planId: plans.id,
                    planSlug: plans.slug,
                    planName: plans.name,
                    planVersionId: planVersions.id,
                    vertical: planVersions.vertical,
                    billingOptionId: billingOptions.id,
                    cycle: billingOptions.cycle,
                    amount: billingOptions.amount
                })
                .from(billingOptions)
                .innerJoin(planVersions, eq(planVersions.id, billingOptions.planVersionId))
                .innerJoin(plans, eq(plans.id, planVersions.planId))
                .where(
                    and(
                        eq(billingOptions.id, billingOptionId),
                        eq(billingOptions.planVersionId, planVersionId)
                    )
                )
                .limit(1);
            if (!row) return null;
            const old = await readCapturedOldAfter({
                tx,
                table: 'billing_option',
                rowId: billingOptionId,
                afterFactId: asOfFactId
            });
            return { ...row, amount: numberAsOf({ old, column: 'amount', live: row.amount }) };
        },
        readComplementAddon: async ({ subscriptionId, asOfFactId }) => {
            const [row] = await tx
                .select({
                    addonInstanceId: addonInstances.id,
                    productId: addonProducts.id,
                    addonId: addons.id,
                    slug: addons.slug,
                    name: addons.name,
                    chargeKind: addonProducts.chargeKind,
                    cycle: addonProducts.cycle,
                    price: addonProducts.price
                })
                .from(addonInstances)
                .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
                .innerJoin(addons, eq(addons.id, addonProducts.addonId))
                .where(eq(addonInstances.complementSubscriptionId, subscriptionId))
                .limit(1);
            if (!row) return null;
            const old = await readCapturedOldAfter({
                tx,
                table: 'addon_product',
                rowId: row.productId,
                afterFactId: asOfFactId
            });
            const { productId: _productId, ...addon } = row;
            return { ...addon, price: numberAsOf({ old, column: 'price', live: row.price }) };
        },
        readAgreementVersionTerms: async ({ subscriptionId }) => {
            const [row] = await tx
                .select({ version: agreementVersions })
                .from(subscriptions)
                .innerJoin(
                    agreementVersions,
                    eq(agreementVersions.id, subscriptions.agreementVersionId)
                )
                .where(eq(subscriptions.id, subscriptionId))
                .limit(1);
            if (
                !row ||
                (row.version.paymentMethod !== 'CARD' && row.version.paymentMethod !== 'MANUAL')
            )
                return null;
            return {
                paymentMethod: row.version.paymentMethod,
                cycle: row.version.cycle,
                amountMinor: row.version.amountMinor,
                currency: row.version.currency
            };
        },
        readPayment: async ({ paymentId }) => {
            const [row] = await tx
                .select({
                    id: payments.id,
                    subscriptionId: payments.subscriptionId,
                    addonInstanceId: payments.addonInstanceId,
                    amount: payments.amount
                })
                .from(payments)
                .where(eq(payments.id, paymentId))
                .limit(1);
            return row ?? null;
        },
        readManualPayment: async ({ manualPaymentId }) => {
            const [row] = await tx
                .select({
                    subscriptionId: manualPayments.subscriptionId,
                    periodStart: manualPayments.periodStart
                })
                .from(manualPayments)
                .where(eq(manualPayments.id, manualPaymentId))
                .limit(1);
            return row ?? null;
        },
        readAddonInstanceSubject: async ({ addonInstanceId }) => {
            // The same owner and vertical rules as the add-on analytics facts (HOS-1883).
            const snapshot = await readAddonFactSnapshot({
                source: { instanceId: addonInstanceId },
                listing: deps?.listing,
                db: tx
            });
            return snapshot
                ? { userId: snapshot.subject.userId, vertical: snapshot.subject.vertical ?? null }
                : null;
        },
        readCreditOfPayment: async ({ paymentId, manualPaymentId }) => {
            const byPayment = paymentId
                ? eq(coveredPeriods.paymentId, paymentId)
                : manualPaymentId
                  ? eq(coveredPeriods.manualPaymentId, manualPaymentId)
                  : null;
            if (!byPayment) return null;
            const [row] = await tx
                .select({
                    id: coveredPeriods.id,
                    subscriptionId: coveredPeriods.subscriptionId,
                    periodStart: coveredPeriods.periodStart
                })
                .from(coveredPeriods)
                .where(byPayment)
                .orderBy(desc(coveredPeriods.creditedAt), desc(coveredPeriods.createdAt))
                .limit(1);
            return row ?? null;
        },
        readMarkReason: async ({ markId }) => {
            const [row] = await tx
                .select({ reason: reconciliationMarks.reason })
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.id, markId))
                .limit(1);
            return row?.reason ?? null;
        },
        readMarkPayments: async ({ markId }) =>
            tx
                .select({
                    paymentId: reconciliationMarkPayments.paymentId,
                    manualPaymentId: reconciliationMarkPayments.manualPaymentId
                })
                .from(reconciliationMarkPayments)
                .where(eq(reconciliationMarkPayments.markId, markId))
                .orderBy(
                    asc(reconciliationMarkPayments.hungAt),
                    asc(reconciliationMarkPayments.id)
                ),
        readMarkOpenedPayment: async ({ markId }) => {
            const paymentId = await readMarkOpenedEventPaymentId({ tx, markId });
            return paymentId ? { paymentId, manualPaymentId: null } : null;
        },
        readAppliedChange: async (args) => {
            const selection = await readAppliedChange({ ...args, executor: tx });
            if (selection.outcome === 'AMBIGUOUS') {
                throw new IntegrationFactUndecidedError({
                    code: 'APPLIED_CHANGE_AMBIGUOUS',
                    detail: `subscription ${args.subscriptionId}: ${selection.candidates} applied changes onto plan version ${args.planVersionId}`
                });
            }
            return selection.outcome === 'FOUND' ? selection.change : null;
        },
        readChangeDirection: async ({ fromPlanVersionId, toPlanVersionId }) => {
            if (!deps?.changeDirection) {
                throw Object.assign(new Error('changeDirection is not wired into the relay'), {
                    code: 'INTEGRATION_CHANGE_DIRECTION_UNWIRED'
                });
            }
            const { direction } = await deps.changeDirection({
                fromPlanVersionId,
                toPlanVersionId
            });
            return direction === 'UP' ? 'upgrade' : 'downgrade';
        }
    };
}
