/**
 * Pure helpers of the HOS-2780 billing translators (spec 7.4, 7.5): the succession
 * chain, the `sequence` of a credit, the `PlanRef` and the subject of a billing
 * event. No database access: the read port feeds them.
 */
import {
    BILLING_CYCLE_MONTHS,
    type IntegrationEventSubject,
    type IntegrationPlanRef,
    type VerticalEnum
} from '@repo/schemas';
import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import type { IntegrationPlanOption } from './integration-billing-read-port';

/** One subscription row as the chain walk reads it. */
export interface IntegrationChainRow {
    readonly id: string;
    readonly class: string;
    readonly succeedsId: string | null;
    readonly succeededById: string | null;
}

/** A succession chain (spec 7.5): `chainId` is the root's id. */
export interface IntegrationChain {
    readonly rootId: string;
    /** Every subscription of the chain, the start row included. */
    readonly memberIds: readonly string[];
}

/**
 * Resolves the chain of `startId` from the rows linked to it (spec 7.5).
 *
 * The spec says "follow `succeeds_id` back to the root", but S18 clears the
 * successor's `succeeds_id` when it closes a succession and records the link on the
 * predecessor's `succeeded_by_id` instead (`succession-close-writes.ts`,
 * `linkClosedPredecessor` + `clearSuccessorLink`). So a row's predecessor is its
 * `succeeds_id` while the succession is open, or the row whose `succeeded_by_id`
 * points at it once closed; both are followed. A `COMPLEMENTO` is its own chain, and
 * only `PRINCIPAL` rows join someone else's chain. A cycle ends the walk.
 *
 * @param input - `{ startId, rows }`: the subscription and the rows linked to it.
 * @returns The root id and the chain's members.
 */
export function resolveSubscriptionChain(input: {
    readonly startId: string;
    readonly rows: readonly IntegrationChainRow[];
}): IntegrationChain {
    const byId = new Map(input.rows.map((row) => [row.id, row]));
    const start = byId.get(input.startId);
    if (start?.class !== 'PRINCIPAL') {
        return { rootId: input.startId, memberIds: [input.startId] };
    }
    const principals = input.rows.filter((row) => row.class === 'PRINCIPAL');
    const predecessorOf = (id: string): string | null => {
        const own = byId.get(id)?.succeedsId ?? null;
        if (own && byId.get(own)?.class === 'PRINCIPAL') return own;
        return principals.find((row) => row.succeededById === id)?.id ?? null;
    };
    const visited = new Set<string>([input.startId]);
    let rootId = input.startId;
    for (let previous = predecessorOf(rootId); previous; previous = predecessorOf(rootId)) {
        if (visited.has(previous)) break;
        visited.add(previous);
        rootId = previous;
    }
    return { rootId, memberIds: principals.map((row) => row.id).sort() };
}

/**
 * The `sequence` of a credit (spec 7.5): the 1-based rank of its `period_start` among
 * the distinct `period_start` values of the chain that ever had a credited
 * `covered_period`, released or not. Every v1 credit is `kind: 'period'` (D-4), so
 * every covered period counts.
 *
 * - A released and re-credited period shares its `period_start`: same `sequence`.
 * - A pause inserts no covered period: it never advances the count.
 * - Any cycle length is one period: the first annual credit is 1.
 *
 * @param input - `{ periodStart, chainPeriodStarts }`.
 * @returns The 1-based sequence.
 */
export function creditSequence(input: {
    readonly periodStart: Date;
    readonly chainPeriodStarts: readonly Date[];
}): number {
    const mine = input.periodStart.getTime();
    const distinct = new Set(input.chainPeriodStarts.map((start) => start.getTime()));
    distinct.add(mine);
    return [...distinct].filter((start) => start <= mine).length;
}

/**
 * Months of a billing cycle (`BILLING_CYCLE_MONTHS`).
 *
 * @param input - `{ cycle }`.
 * @returns The months.
 * @throws IntegrationFactUndecidedError `UNKNOWN_BILLING_CYCLE` for a cycle the
 *   catalog does not know (the `billing_option` CHECK forbids it).
 */
export function cycleMonthsOf(input: { readonly cycle: string }): number {
    const months = (BILLING_CYCLE_MONTHS as Readonly<Record<string, number>>)[input.cycle];
    if (months === undefined) {
        throw new IntegrationFactUndecidedError({
            code: 'UNKNOWN_BILLING_CYCLE',
            detail: `cycle ${input.cycle}`
        });
    }
    return months;
}

/**
 * The contract's `PlanRef` (list prices only). `monthlyListAmountMinor` is the list
 * amount divided by the cycle's months, rounded to the nearest centavo.
 *
 * @param input - `{ option }`: the billing option, its amount already as of the fact.
 * @returns The plan reference.
 */
export function buildPlanRef(input: {
    readonly option: IntegrationPlanOption;
}): IntegrationPlanRef {
    const { option } = input;
    const cycleMonths = cycleMonthsOf({ cycle: option.cycle });
    return {
        planId: option.planId,
        planSlug: option.planSlug,
        planName: option.planName,
        planVersionId: option.planVersionId,
        vertical: option.vertical as VerticalEnum,
        billingCycle: option.cycle,
        cycleMonths,
        listAmountMinor: option.amount,
        monthlyListAmountMinor: Math.round(option.amount / cycleMonths),
        currency: 'ARS'
    };
}

/**
 * The subject of a billing event: the subscription's owner and vertical, never null
 * for `subscription.*` and `payment.*` (spec 7.4). Null for a row without them (only
 * a `LAPIDA` may lack them), which never produces an event.
 *
 * @param input - `{ userId, vertical }` of the subscription.
 * @returns The subject, or null.
 */
export function billingSubject(input: {
    readonly userId: string | null;
    readonly vertical: string | null;
}): IntegrationEventSubject | null {
    if (!input.userId || !input.vertical) return null;
    return { userId: input.userId, vertical: input.vertical as VerticalEnum };
}
