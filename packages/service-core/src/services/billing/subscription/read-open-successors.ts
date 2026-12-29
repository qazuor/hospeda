import {
    and,
    billingOptions,
    eq,
    findPendingAttemptById,
    getDb,
    inArray,
    ne,
    plans,
    planVersions,
    subscriptions
} from '@repo/db';
import { BillingCycleSchema } from '@repo/schemas';
import { z } from 'zod';
import { readResumableCheckoutUrl } from './resolve-live-commitment';

const arsCurrencySchema = z.literal('ARS');

/** The plan change of one subscription that still waits for its Mercado Pago authorization. */
export interface OpenSuccession {
    readonly checkoutOpen: true;
    readonly checkoutDeadline: string | null;
    readonly successorId: string;
    readonly checkoutUrl: string | null;
    /** The plan, list price and cycle the open checkout is for. */
    readonly target: {
        readonly slug: string;
        readonly name: string;
        readonly amount: number;
        readonly currency: 'ARS';
        readonly cycle: z.infer<typeof BillingCycleSchema>;
    };
}

/**
 * Reads the open plan-change checkouts of a set of subscriptions.
 *
 * HOS-2351: an open succession is read from its successor's `succeeds_id`, never from the
 * predecessor's `succeeded_by_id`, which S18 writes only when the succession closes.
 *
 * @param input.predecessorIds - The subscriptions being changed.
 * @returns The open succession of each predecessor that has one.
 */
export async function readOpenSuccessors(input: {
    readonly predecessorIds: readonly string[];
}): Promise<ReadonlyMap<string, OpenSuccession>> {
    if (input.predecessorIds.length === 0) return new Map();
    const successors = await getDb()
        .select({
            id: subscriptions.id,
            succeedsId: subscriptions.succeedsId,
            authorizationWindowEndsAt: subscriptions.authorizationWindowEndsAt,
            slug: plans.slug,
            name: plans.name,
            amount: billingOptions.amount,
            currency: billingOptions.currency,
            cycle: billingOptions.cycle
        })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .innerJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
        .where(
            and(
                inArray(subscriptions.succeedsId, [...input.predecessorIds]),
                eq(subscriptions.class, 'PRINCIPAL'),
                // AC-3.14: a child of an agreement is never one of the owner's own subscriptions.
                ne(subscriptions.paymentMethod, 'AGREEMENT'),
                // The only live successor state with an open checkout (S1).
                eq(subscriptions.status, 'PENDING_AUTHORIZATION')
            )
        );
    const entries = await Promise.all(
        successors.map(async (successor) => {
            // HOS-2344: the open successor checkout can be resumed from Mi suscripción.
            const commitment = await findPendingAttemptById({ subscriptionId: successor.id });
            const succession: OpenSuccession = {
                checkoutOpen: true,
                checkoutDeadline: successor.authorizationWindowEndsAt?.toISOString() ?? null,
                successorId: successor.id,
                checkoutUrl: commitment ? readResumableCheckoutUrl({ commitment }) : null,
                target: {
                    slug: successor.slug,
                    name: successor.name,
                    amount: successor.amount,
                    currency: arsCurrencySchema.parse(successor.currency),
                    cycle: BillingCycleSchema.parse(successor.cycle)
                }
            };
            return [successor.succeedsId, succession] as const;
        })
    );
    return new Map(entries.flatMap(([id, succession]) => (id ? [[id, succession] as const] : [])));
}
