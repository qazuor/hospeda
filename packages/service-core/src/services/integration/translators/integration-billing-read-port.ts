import type { VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    addonInstances,
    addonProducts,
    addons,
    and,
    asc,
    billingOptions,
    coveredPeriods,
    type DrizzleClient,
    desc,
    eq,
    gt,
    inArray,
    integrationFacts,
    manualPayments,
    or,
    payments,
    plans,
    planVersions,
    reconciliationMarkPayments,
    subscriptions
} from '@repo/db';
import type { IntegrationCapturedTableName } from '@repo/schemas';
import {
    readAnchorInForceAt,
    readAppliedChangeBoundary
} from '../../billing/reconciliation/sweep/comparisons/applied-change-anchor';
import {
    type IntegrationChain,
    type IntegrationChainRow,
    resolveSubscriptionChain
} from './billing-values';
import type { FactRow } from './fact-values';

/** The subscription columns the billing translators read (spec 7.4). */
export interface IntegrationSubscriptionRow {
    readonly id: string;
    readonly userId: string | null;
    readonly vertical: string | null;
    readonly class: string;
    readonly paymentMethod: string | null;
    readonly planVersionId: string | null;
    readonly billingOptionId: string | null;
}

/** A plan version and billing option pair. */
export interface IntegrationSubscriptionAnchor {
    readonly planVersionId: string;
    readonly billingOptionId: string;
}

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

/** The provider payment columns the billing translators read. */
export interface IntegrationPaymentRow {
    readonly id: string;
    readonly subscriptionId: string | null;
    readonly addonInstanceId: string | null;
    readonly amount: number;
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
 * amounts and the chargeback mark's payment. Every method is a read.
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
    /** The provider payment, or null when the id matches nothing. */
    readonly readPayment: (input: {
        readonly paymentId: string;
    }) => Promise<IntegrationPaymentRow | null>;
    /** The subscription of a manual payment, or null when the id matches nothing. */
    readonly readManualPaymentSubscriptionId: (input: {
        readonly manualPaymentId: string;
    }) => Promise<string | null>;
    /**
     * The credit of a payment (spec 7.13): the `covered_period` whose `payment_id` /
     * `manual_payment_id` is this payment, open or released; the latest credited when
     * there are several. Null when the payment never had one.
     */
    readonly readCreditOfPayment: (
        input: IntegrationPaymentRef
    ) => Promise<IntegrationCredit | null>;
    /** The payment hung on a reconciliation mark (`reconciliation_mark_payment`), the first hung. */
    readonly readMarkPayment: (input: {
        readonly markId: string;
    }) => Promise<IntegrationPaymentRef | null>;
    /** When an S38 change onto this pair took effect (its recorded `effective_at`). */
    readonly readAppliedChangeEffectiveAt: (input: {
        readonly subscriptionId: string;
        readonly planVersionId: string;
        readonly billingOptionId: string;
    }) => Promise<Date | null>;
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
     */
    readonly changeDirection?: VerticalsForBilling['changeDirection'];
}

/** Deepest succession chain walked (a chain is a handful of rows; this bounds a cycle). */
const MAX_CHAIN_STEPS = 64;

/**
 * The `old` side of the first UPDATE fact of one captured row whose id is greater than
 * `afterFactId`, or null when there is none.
 *
 * **Why this makes a live read exact (spec 7.4, R-6).** A translator runs up to one
 * relay cycle after its fact committed, so a live read of a mutable row (a billing
 * option amount) may already include a change committed afterwards. Every committed
 * change of a captured row left an UPDATE fact whose `old` carries the row's watched
 * and key columns just before it, and a fact stays in `integration_fact` until its own
 * relay run deletes it. So "the row as of fact F" is the `old` of the first fact of
 * that row ordered after F, and the live row when there is none.
 *
 * **The order is the fact id, over the whole table, not the batch.** The batch is in
 * `(txid, id)` order, which is transaction START order, and it holds only the facts
 * below the current xmin: a price change committed by a transaction above the xmin, a
 * failed fact or one past the batch limit is visible in the live row but absent from
 * the batch, so a batch-only look-ahead leaks it. The fact id comes from a sequence
 * with `CACHE 1` (migration 0263), so ids grow in real time, statement by statement:
 * - two changes of the SAME row are serialised by its row lock, so the second one's
 *   fact is inserted after the first commits: for one row, fact id order IS commit
 *   order, and the first fact after F is the earliest change after F;
 * - F and a change P of another row (a credit and a price) do not conflict. If P
 *   committed before F's statement ran, `P.id < F.id`; if F's transaction committed
 *   before P's statement ran, `P.id > F.id`. Either way the id order matches the
 *   commit order. Only when the two transactions overlap AND P's statement ran first
 *   while P committed last does the id order differ from commit order; PostgreSQL
 *   records no commit order (no `track_commit_timestamp`), so no reader can tell, and
 *   placing P before F is still a valid serial order of two non-conflicting
 *   transactions.
 *
 * Callers read the live row FIRST and this SECOND (two statements, read committed): a
 * change committing between them is then either already in the live value and absent
 * here (and placed before F, as it would be had it committed earlier), or present
 * here with `old` equal to the live value. Reading in the other order could miss it in
 * both places. A requeued failed fact whose later changes were already translated and
 * deleted reads the value as of its requeue; that is the one case left inexact.
 */
async function readCapturedOldAfter(input: {
    readonly tx: DrizzleClient;
    readonly table: IntegrationCapturedTableName;
    readonly rowId: string;
    readonly afterFactId: number;
}): Promise<FactRow> {
    const [row] = await input.tx
        .select({ old: integrationFacts.old })
        .from(integrationFacts)
        .where(
            and(
                eq(integrationFacts.tableName, input.table),
                eq(integrationFacts.rowId, input.rowId),
                eq(integrationFacts.op, 'UPDATE'),
                gt(integrationFacts.id, input.afterFactId)
            )
        )
        .orderBy(asc(integrationFacts.id))
        .limit(1);
    return (row?.old as FactRow | undefined) ?? null;
}

/** A numeric column of an `old` side, or the live value when the side lacks it. */
function numberAsOf(input: {
    readonly old: FactRow;
    readonly column: string;
    readonly live: number;
}): number {
    const value = input.old?.[input.column];
    return typeof value === 'number' && Number.isInteger(value) ? value : input.live;
}

/**
 * Reads the succession chain rows reachable from `subscriptionId` by following each
 * row's own links (`succeeds_id` back while a succession is open, `succeeded_by_id`
 * both ways once S18 closed it), always by primary key.
 *
 * It never searches by `succeeds_id` (who points at me?), so an OPEN successor of
 * the subscription is not found. That is deliberate: such a search also returns cut
 * successors (S31 keeps their `succeeds_id`), the live-term trap G-R1-E guards
 * against. Nothing is lost for the credit `sequence`: the root is reached through
 * the backward links, and an open successor's first charge is strictly after the
 * predecessor's authorization window (G-R1-B), so none of its periods starts at or
 * before a predecessor's credit and none could count in that credit's rank.
 */
async function readChainRows(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
}): Promise<readonly IntegrationChainRow[]> {
    const known = new Map<string, IntegrationChainRow>();
    let frontier: string[] = [input.subscriptionId];
    for (let step = 0; frontier.length > 0 && step < MAX_CHAIN_STEPS; step += 1) {
        const rows = await input.tx
            .select({
                id: subscriptions.id,
                class: subscriptions.class,
                succeedsId: subscriptions.succeedsId,
                succeededById: subscriptions.succeededById
            })
            .from(subscriptions)
            .where(
                or(
                    inArray(subscriptions.id, frontier),
                    inArray(subscriptions.succeededById, frontier)
                )
            );
        const next = new Set<string>();
        for (const row of rows) {
            if (!known.has(row.id)) {
                known.set(row.id, row);
                next.add(row.id);
            }
            for (const linked of [row.succeedsId, row.succeededById]) {
                if (linked && !known.has(linked)) next.add(linked);
            }
        }
        // New rows (to find a closed predecessor pointing at them) and linked ids not read yet.
        frontier = [...next];
    }
    return [...known.values()];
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
                billingOptionId: subscriptions.billingOptionId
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
        readManualPaymentSubscriptionId: async ({ manualPaymentId }) => {
            const [row] = await tx
                .select({ subscriptionId: manualPayments.subscriptionId })
                .from(manualPayments)
                .where(eq(manualPayments.id, manualPaymentId))
                .limit(1);
            return row?.subscriptionId ?? null;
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
        readMarkPayment: async ({ markId }) => {
            const [row] = await tx
                .select({
                    paymentId: reconciliationMarkPayments.paymentId,
                    manualPaymentId: reconciliationMarkPayments.manualPaymentId
                })
                .from(reconciliationMarkPayments)
                .where(eq(reconciliationMarkPayments.markId, markId))
                .orderBy(asc(reconciliationMarkPayments.hungAt), asc(reconciliationMarkPayments.id))
                .limit(1);
            return row ?? null;
        },
        readAppliedChangeEffectiveAt: (args) =>
            readAppliedChangeBoundary({ ...args, executor: tx }),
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
