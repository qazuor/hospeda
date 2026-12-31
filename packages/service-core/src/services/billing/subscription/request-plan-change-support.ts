import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    billingOptions,
    coveredPeriods,
    desc,
    eq,
    getDb,
    lte,
    payments,
    plans,
    planVersions,
    promoRedemptions,
    providerLinks,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import {
    actStartInstant,
    assertFreshForAct,
    confirmAuthorizationMutation,
    type PaymentProvider
} from '@repo/payments';
import {
    BILLING_CYCLE_MONTHS,
    type BillingCycle,
    BillingCycleSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { addCalendarMonths } from '@repo/utils';
import { ServiceError } from '../../../types/index.js';
import { exitPlanMigration } from '../plan-migration/plan-migration-exit.js';
import { endPromoRedemptions } from '../promo/end-promo-redemptions.js';
import {
    MAX_SUCCESSION_CHAIN_ROWS,
    successorDeclaredFromPayingBase
} from './paying-predecessor-successor.js';
import { resolveScheduledChangeHold } from './scheduled-change-hold.js';
import {
    computeRemainingCreditValue,
    computeUnusedPeriodValue,
    convertUnusedValueToCredit,
    type SuccessorCredit,
    type UnusedValue
} from './successor-credit.js';

/** Reads only the caller's subscription, its provider link and the family of its plan. */
export async function readPlanChangeOrigin(input: {
    readonly subscriptionId: string;
    readonly userId: string;
}) {
    const [row] = await getDb()
        .select({
            subscription: subscriptions,
            providerId: providerLinks.providerId,
            family: plans.family
        })
        .from(subscriptions)
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .leftJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(eq(subscriptions.id, input.subscriptionId), eq(subscriptions.userId, input.userId))
        )
        .limit(1);
    if (!row)
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            'Subscription not found',
            undefined,
            'SUBSCRIPTION_NOT_FOUND'
        );
    return row;
}

/** Reads the persisted source cycle for DEC-SUB-006 plan-change routing. */
export async function readPlanChangeOriginCycle(input: {
    readonly billingOptionId: string;
}): Promise<BillingCycle> {
    const [row] = await getDb()
        .select({ cycle: billingOptions.cycle })
        .from(billingOptions)
        .where(eq(billingOptions.id, input.billingOptionId))
        .limit(1);
    const cycle = BillingCycleSchema.safeParse(row?.cycle);
    if (!cycle.success)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unknown predecessor cycle',
            undefined,
            'PLAN_CHANGE_INVALID_CYCLE'
        );
    return cycle.data;
}

/** Reads the destination's persisted list price, plan identity and family. */
export async function readPlanChangeTarget(input: { readonly billingOptionId: string }) {
    const [row] = await getDb()
        .select({
            id: billingOptions.id,
            planVersionId: billingOptions.planVersionId,
            amount: billingOptions.amount,
            currency: billingOptions.currency,
            cycle: billingOptions.cycle,
            vertical: planVersions.vertical,
            family: plans.family
        })
        .from(billingOptions)
        .innerJoin(planVersions, eq(planVersions.id, billingOptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(eq(billingOptions.id, input.billingOptionId))
        .limit(1);
    if (!row)
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            'Billing option not found',
            undefined,
            'BILLING_OPTION_NOT_FOUND'
        );
    return row;
}

/** The facts of one succession-chain row that decide the paid value it still holds. */
interface CreditChainRow {
    readonly id: string;
    readonly createdAt: Date;
    readonly amountMinor: number;
    readonly cycle: BillingCycle;
    readonly declaredFromPayingBase: boolean;
}

/** Reads one chain row by its id, or the closed predecessor of a row by `succeeded_by_id`. */
async function readCreditChainRow(
    input: { readonly id: string } | { readonly successorId: string }
): Promise<CreditChainRow | null> {
    const [row] = await getDb()
        .select({
            id: subscriptions.id,
            createdAt: subscriptions.createdAt,
            class: subscriptions.class,
            paymentMethod: subscriptions.paymentMethod,
            firstChargeAt: subscriptions.firstChargeAt,
            authorizationWindowEndsAt: subscriptions.authorizationWindowEndsAt,
            amountMinor: billingOptions.amount,
            cycle: billingOptions.cycle
        })
        .from(subscriptions)
        .innerJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
        .where(
            'id' in input
                ? eq(subscriptions.id, input.id)
                : eq(subscriptions.succeededById, input.successorId)
        )
        .limit(1);
    if (!row) return null;
    const cycle = BillingCycleSchema.safeParse(row.cycle);
    if (!cycle.success)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unknown predecessor cycle',
            undefined,
            'PLAN_CHANGE_INVALID_CYCLE'
        );
    return {
        id: row.id,
        createdAt: row.createdAt,
        amountMinor: row.amountMinor,
        cycle: cycle.data,
        declaredFromPayingBase: successorDeclaredFromPayingBase({ successor: row })
    };
}

/**
 * Reads what the row's own charges say at `now`: the unused value of the open paid period that
 * covers it, and whether any charge had started a period by then, refunded ones included.
 */
async function readOwnPaidValue(input: {
    readonly row: CreditChainRow;
    readonly now: Date;
}): Promise<{ readonly unused: UnusedValue | null; readonly wasCharged: boolean }> {
    const periods = await getDb()
        .select({
            periodStart: coveredPeriods.periodStart,
            releasedAt: coveredPeriods.releasedAt,
            amount: payments.amount
        })
        .from(coveredPeriods)
        .leftJoin(payments, eq(payments.id, coveredPeriods.paymentId))
        .where(
            and(
                eq(coveredPeriods.subscriptionId, input.row.id),
                lte(coveredPeriods.periodStart, input.now)
            )
        )
        .orderBy(desc(coveredPeriods.periodStart));
    for (const period of periods) {
        if (period.releasedAt !== null || period.amount === null) continue;
        const periodEnd = addCalendarMonths({
            from: period.periodStart,
            months: BILLING_CYCLE_MONTHS[input.row.cycle],
            dayOverflow: 'clamp'
        });
        if (periodEnd > input.now)
            return {
                unused: computeUnusedPeriodValue({
                    paidAmountMinor: period.amount,
                    periodStart: period.periodStart,
                    periodEnd,
                    now: input.now
                }),
                wasCharged: true
            };
    }
    return { unused: null, wasCharged: periods.length > 0 };
}

/**
 * Reads the paid value the predecessor still holds and converts it into the successor's credit.
 *
 * The value is the unused part of the predecessor's own paid period (DEC-SUB-006). A predecessor
 * that was never charged lives on the credit of an earlier plan change (HOS-4489): the chain is
 * walked back by `succeeded_by_id` to the paid period that funded it, and each hop then discounts
 * what its row used. An abandoned successor is never in the chain, because only S18 writes that
 * link. A charge that entered after the next hop was born is ignored: that hop's credit was fixed
 * without it.
 *
 * @throws {Error} When the chain has a cycle or exceeds {@link MAX_SUCCESSION_CHAIN_ROWS}
 */
export async function readSuccessorCredit(input: {
    readonly subscriptionId: string;
    readonly now: Date;
    readonly targetAmountMinor: number;
    readonly targetCycle: BillingCycle;
}): Promise<SuccessorCredit> {
    const noCredit: SuccessorCredit = { creditDays: 0, unusedMinor: 0 };
    const visited = new Set<string>();
    const creditedRows: { readonly row: CreditChainRow; readonly until: Date }[] = [];
    let row = await readCreditChainRow({ id: input.subscriptionId });
    let until = input.now;
    let unused: UnusedValue | null = null;
    while (unused === null) {
        if (row === null) return noCredit;
        if (visited.has(row.id))
            throw new Error(`Succession chain of ${input.subscriptionId} has a cycle at ${row.id}`);
        if (visited.size >= MAX_SUCCESSION_CHAIN_ROWS)
            throw new Error(
                `Succession chain of ${input.subscriptionId} exceeds ${MAX_SUCCESSION_CHAIN_ROWS} rows`
            );
        visited.add(row.id);
        const own = await readOwnPaidValue({ row, now: until });
        unused = own.unused;
        if (unused !== null) break;
        if (own.wasCharged || !row.declaredFromPayingBase || row.amountMinor <= 0) return noCredit;
        creditedRows.push({ row, until });
        until = row.createdAt;
        row = await readCreditChainRow({ successorId: row.id });
    }
    for (const hop of creditedRows.reverse()) {
        const { creditDays } = convertUnusedValueToCredit({
            unused,
            now: hop.row.createdAt,
            targetAmountMinor: hop.row.amountMinor,
            targetCycle: hop.row.cycle
        });
        unused = computeRemainingCreditValue({
            granted: unused,
            creditDays,
            bornAt: hop.row.createdAt,
            now: hop.until
        });
    }
    return convertUnusedValueToCredit({
        unused,
        now: input.now,
        targetAmountMinor: input.targetAmountMinor,
        targetCycle: input.targetCycle
    });
}

/** Reads the complete queued change for collision handling. */
export async function readScheduledPlanChange(input: { readonly subscriptionId: string }) {
    const [row] = await getDb()
        .select()
        .from(subscriptionScheduledChanges)
        .where(eq(subscriptionScheduledChanges.subscriptionId, input.subscriptionId))
        .limit(1);
    return row ?? null;
}

/** Writes the downgrade's queue and ends its promo in one local transaction. */
export async function queueDowngrade(input: {
    readonly subscriptionId: string;
    readonly targetPlanVersionId: string;
    readonly targetBillingOptionId: string;
    readonly effectiveAt: Date;
    readonly keepSelection?: Record<string, string[]>;
    /** The instant the downgrade was decided; it ends the promos (HOS-2352). */
    readonly now: Date;
}): Promise<void> {
    const { now, ...queued } = input;
    await getDb().transaction(async (tx) => {
        await tx
            .insert(subscriptionScheduledChanges)
            .values({ ...queued, keepSelection: queued.keepSelection ?? null });
        await exitPlanMigration({
            tx,
            subscriptionId: input.subscriptionId,
            reason: 'CAMBIO_DE_PLAN'
        });
        await tx
            .update(promoRedemptions)
            .set(endPromoRedemptions({ endedAt: input.now, reason: 'DOWNGRADE' }))
            .where(eq(promoRedemptions.subscriptionId, input.subscriptionId));
    });
}

/** The refusal of a local write whose queue or anchor moved since it was read. */
function planChangeStateChanged(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'Plan change state changed',
        undefined,
        'PLAN_CHANGE_STATE_CHANGED'
    );
}

/** Repeats the hold rule under the lock, with the instant the lock was obtained. */
function assertQueuedChangeNotHeld(input: {
    readonly change: Parameters<typeof resolveScheduledChangeHold>[0]['change'];
    readonly clock: Clock;
}): void {
    const hold = resolveScheduledChangeHold({ change: input.change, now: input.clock.now() });
    if (hold === 'SCHEDULED_CHANGE_DUE')
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Scheduled plan change is already due',
            undefined,
            'SCHEDULED_CHANGE_DUE'
        );
    if (hold) throw planChangeStateChanged();
}

/** Mutates a provider authorization to a persisted list price and confirms the result. */
export async function mutatePlanChangeAmount(input: {
    readonly authorizationId: string;
    readonly amount: { readonly amountMinor: number; readonly currency: string };
    readonly clock: Clock;
    readonly provider: PaymentProvider;
}): Promise<void> {
    const act = { kind: 'decision' as const, startedAt: input.clock.now() };
    actStartInstant({ act });
    const acknowledgement = await input.provider.changeAmount({
        authorizationId: input.authorizationId,
        amount: input.amount
    });
    const confirmation = await confirmAuthorizationMutation({
        provider: input.provider,
        acknowledgement,
        sent: { amount: input.amount }
    });
    assertFreshForAct({ read: confirmation.read, act }).snapshot;
    if (confirmation.outcome !== 'applied')
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Provider did not apply plan amount',
            undefined,
            'PLAN_CHANGE_MUTATION_NOT_APPLIED'
        );
}

/** Replaces a customer downgrade only while its source row and old queue remain current. */
export async function replaceQueuedDowngrade(input: {
    readonly subscriptionId: string;
    readonly expectedQueueId: string;
    readonly sourcePlanVersionId: string;
    readonly sourceBillingOptionId: string;
    readonly targetPlanVersionId: string;
    readonly targetBillingOptionId: string;
    readonly effectiveAt: Date;
    readonly keepSelection?: Record<string, string[]>;
    /** The instant the downgrade was decided; it ends the promos (HOS-2352). */
    readonly now: Date;
    readonly clock: Clock;
}): Promise<void> {
    await getDb().transaction(async (tx) => {
        const [subscription] = await tx
            .select({
                status: subscriptions.status,
                planVersionId: subscriptions.planVersionId,
                billingOptionId: subscriptions.billingOptionId
            })
            .from(subscriptions)
            .where(eq(subscriptions.id, input.subscriptionId))
            .limit(1)
            .for('update');
        const [queued] = await tx
            .select({
                id: subscriptionScheduledChanges.id,
                effectiveAt: subscriptionScheduledChanges.effectiveAt,
                planMigrationSubscriptionId:
                    subscriptionScheduledChanges.planMigrationSubscriptionId
            })
            .from(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.subscriptionId, input.subscriptionId))
            .limit(1);
        if (
            subscription?.status !== 'ACTIVE' ||
            subscription.planVersionId !== input.sourcePlanVersionId ||
            subscription.billingOptionId !== input.sourceBillingOptionId ||
            queued?.id !== input.expectedQueueId
        )
            throw planChangeStateChanged();
        assertQueuedChangeNotHeld({ change: queued, clock: input.clock });
        await tx
            .delete(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.id, queued.id));
        await tx.insert(subscriptionScheduledChanges).values({
            subscriptionId: input.subscriptionId,
            targetPlanVersionId: input.targetPlanVersionId,
            targetBillingOptionId: input.targetBillingOptionId,
            effectiveAt: input.effectiveAt,
            keepSelection: input.keepSelection ?? null
        });
        await exitPlanMigration({
            tx,
            subscriptionId: input.subscriptionId,
            reason: 'CAMBIO_DE_PLAN'
        });
        await tx
            .update(promoRedemptions)
            .set(endPromoRedemptions({ endedAt: input.now, reason: 'DOWNGRADE' }))
            .where(eq(promoRedemptions.subscriptionId, input.subscriptionId));
    });
}

/** Cancels a queued downgrade only while its source and queue remain current. The subscription
 * row lock serializes this with S38, and DELETE RETURNING detects a queue row removed meanwhile.
 */
export async function removeQueuedDowngrade(input: {
    readonly subscriptionId: string;
    readonly expectedQueueId: string;
    readonly sourcePlanVersionId: string;
    readonly sourceBillingOptionId: string;
    readonly clock: Clock;
}): Promise<void> {
    await getDb().transaction(async (tx) => {
        const [subscription] = await tx
            .select({
                status: subscriptions.status,
                planVersionId: subscriptions.planVersionId,
                billingOptionId: subscriptions.billingOptionId
            })
            .from(subscriptions)
            .where(eq(subscriptions.id, input.subscriptionId))
            .limit(1)
            .for('update');
        const [queued] = await tx
            .select({
                id: subscriptionScheduledChanges.id,
                effectiveAt: subscriptionScheduledChanges.effectiveAt,
                planMigrationSubscriptionId:
                    subscriptionScheduledChanges.planMigrationSubscriptionId
            })
            .from(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.subscriptionId, input.subscriptionId))
            .limit(1);
        if (
            subscription?.status !== 'ACTIVE' ||
            subscription.planVersionId !== input.sourcePlanVersionId ||
            subscription.billingOptionId !== input.sourceBillingOptionId ||
            queued?.id !== input.expectedQueueId
        )
            throw planChangeStateChanged();
        assertQueuedChangeNotHeld({ change: queued, clock: input.clock });
        const deleted = await tx
            .delete(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.id, queued.id))
            .returning({ id: subscriptionScheduledChanges.id });
        if (deleted.length === 0) throw planChangeStateChanged();
    });
}
