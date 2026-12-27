import {
    billingOptions,
    eq,
    getDb,
    inArray,
    plans,
    planVersions,
    subscriptionScheduledChanges
} from '@repo/db';
import { BillingCycleSchema } from '@repo/schemas';
import { z } from 'zod';
import { resolveScheduledChangeHold } from './scheduled-change-hold.js';

const arsCurrencySchema = z.literal('ARS');

/** The plan change queued on a subscription, as its owner reads it. */
export interface OwnScheduledChange {
    readonly effectiveAt: string;
    /** The plan, list price and cycle that start on that date. */
    readonly target: {
        readonly slug: string;
        readonly name: string;
        readonly amount: number;
        readonly currency: 'ARS';
        readonly cycle: z.infer<typeof BillingCycleSchema>;
    };
    /** The owner asked for it and its date has not arrived, so they can still take it back. */
    readonly undoable: boolean;
}

/** One queued row with the plan it leads to. */
export interface ScheduledChangeRow {
    readonly effectiveAt: Date;
    readonly planMigrationSubscriptionId: string | null;
    readonly slug: string;
    readonly name: string;
    readonly amount: number;
    readonly currency: string;
    readonly cycle: string;
}

/**
 * Words one queued row for its owner.
 *
 * @param input.row - The queued row with its target plan and option.
 * @param input.now - The caller's clock instant.
 * @returns The change with its target and whether the owner may undo it.
 */
export function toOwnScheduledChange(input: {
    readonly row: ScheduledChangeRow;
    readonly now: Date;
}): OwnScheduledChange {
    const { row, now } = input;
    return {
        effectiveAt: row.effectiveAt.toISOString(),
        target: {
            slug: row.slug,
            name: row.name,
            amount: row.amount,
            currency: arsCurrencySchema.parse(row.currency),
            cycle: BillingCycleSchema.parse(row.cycle)
        },
        undoable: resolveScheduledChangeHold({ change: row, now }) === null
    };
}

/**
 * Reads the plan changes queued on a set of subscriptions (HOS-2381). The unique subscription FK
 * allows at most one queued row per subscription.
 *
 * @param input.subscriptionIds - The subscriptions to read.
 * @param input.now - The caller's clock instant.
 * @returns The queued change of each subscription that has one.
 */
export async function readScheduledChanges(input: {
    readonly subscriptionIds: readonly string[];
    readonly now: Date;
}): Promise<ReadonlyMap<string, OwnScheduledChange>> {
    if (input.subscriptionIds.length === 0) return new Map();
    const rows = await getDb()
        .select({
            subscriptionId: subscriptionScheduledChanges.subscriptionId,
            effectiveAt: subscriptionScheduledChanges.effectiveAt,
            planMigrationSubscriptionId: subscriptionScheduledChanges.planMigrationSubscriptionId,
            slug: plans.slug,
            name: plans.name,
            amount: billingOptions.amount,
            currency: billingOptions.currency,
            cycle: billingOptions.cycle
        })
        .from(subscriptionScheduledChanges)
        .innerJoin(
            planVersions,
            eq(planVersions.id, subscriptionScheduledChanges.targetPlanVersionId)
        )
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .innerJoin(
            billingOptions,
            eq(billingOptions.id, subscriptionScheduledChanges.targetBillingOptionId)
        )
        .where(inArray(subscriptionScheduledChanges.subscriptionId, [...input.subscriptionIds]));
    return new Map(
        rows.map((row) => [row.subscriptionId, toOwnScheduledChange({ row, now: input.now })])
    );
}
