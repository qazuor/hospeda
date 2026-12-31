import { billingOptions, domainEventModel } from '@repo/db';
import {
    BILLING_CYCLES,
    type BillingCycle,
    type PlanPublicationPrice,
    type PlanVersionPriceInput,
    ServiceErrorCode
} from '@repo/schemas';
import type { Actor, DrizzleClient } from '../../types';
import { ServiceError } from '../../types';
import { assertCyclePriceActionPermitted } from '../billing/pricing/cycle-price-authorization.js';
import { assertProviderPriceBounds } from '../billing/pricing/cycle-price-bounds.js';
import { PLAN_PUBLICATION_REJECTIONS } from './plan-publication.rejections.js';
import type { PublicationContext } from './plan-publication.types.js';

/**
 * The prices of a version being published (HOS-4516). A version and its prices are born in the
 * same transaction: published apart, the plan was on sale without a price (and gone from the
 * public page) or with the old one until somebody set the new one.
 */

/** The cycles the version offers: the requested ones, else the current ones plus the priced ones. */
export function offeredCycles(input: {
    readonly context: Pick<PublicationContext, 'content' | 'previousPrices'>;
}): readonly BillingCycle[] {
    const { content, previousPrices = [] } = input.context;
    const cycles = new Set(
        content.cycles ?? [...previousPrices, ...(content.prices ?? [])].map(({ cycle }) => cycle)
    );
    return BILLING_CYCLES.filter((cycle) => cycles.has(cycle));
}

/**
 * Resolves the price of each offered cycle: the requested one, else the current version's.
 *
 * @param input.context - The publication context, already validated
 * @returns The prices to write with the version
 * @throws ServiceError VALIDATION_ERROR when a version on sale would lack a price, when a price
 *   names a cycle the version does not offer, or when the plan is not sellable by construction
 */
export function resolveVersionPrices(input: {
    readonly context: PublicationContext;
}): readonly PlanVersionPriceInput[] {
    const { content, role, previousPrices = [] } = input.context;
    const requested = content.prices ?? [];
    const reject = (message: string): never => {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, message);
    };
    if (role !== null) {
        if (requested.length > 0) reject(PLAN_PUBLICATION_REJECTIONS.priceOnNonSellableRole);
        return [];
    }
    const cycles = offeredCycles({ context: input.context });
    if (requested.some(({ cycle }) => !cycles.includes(cycle)))
        reject(PLAN_PUBLICATION_REJECTIONS.priceOutsideCycles);
    const prices = cycles.flatMap((cycle) => {
        const price =
            requested.find((item) => item.cycle === cycle) ??
            previousPrices.find((item) => item.cycle === cycle);
        return price ? [{ cycle, amount: price.amount }] : [];
    });
    if (content.sellable && (prices.length === 0 || prices.length < cycles.length))
        reject(PLAN_PUBLICATION_REJECTIONS.sellableWithoutPrice);
    for (const { amount } of prices) assertProviderPriceBounds({ amount });
    return prices;
}

/** Pairs each cycle of either version with its price before and after. */
export function comparePrices(input: {
    readonly previousPrices: readonly PlanVersionPriceInput[];
    readonly prices: readonly PlanVersionPriceInput[];
}): PlanPublicationPrice[] {
    const amountOf = (list: readonly PlanVersionPriceInput[], cycle: BillingCycle) =>
        list.find((item) => item.cycle === cycle)?.amount ?? null;
    return BILLING_CYCLES.map((cycle) => ({
        cycle,
        previousAmount: amountOf(input.previousPrices, cycle),
        newAmount: amountOf(input.prices, cycle)
    })).filter(({ previousAmount, newAmount }) => previousAmount !== null || newAmount !== null);
}

/** Setting a different price is action 19, so it needs that permission too. */
export function assertPriceChangesPermitted(input: {
    readonly actor: Actor;
    readonly comparison: readonly PlanPublicationPrice[];
}): void {
    const changes = input.comparison.some(
        ({ previousAmount, newAmount }) => newAmount !== null && newAmount !== previousAmount
    );
    if (changes) assertCyclePriceActionPermitted({ actor: input.actor });
}

/** Writes the prices of a just published version and records each one that changed. */
export async function writeVersionPrices(input: {
    readonly tx: DrizzleClient;
    readonly actor: Actor;
    readonly planVersionId: string;
    readonly comparison: readonly PlanPublicationPrice[];
    readonly correlationId: string;
}): Promise<void> {
    const { tx, actor, planVersionId, comparison, correlationId } = input;
    const values = comparison.flatMap(({ cycle, newAmount }) =>
        newAmount === null ? [] : [{ planVersionId, cycle, amount: newAmount, currency: 'ARS' }]
    );
    if (values.length === 0) return;
    const written = await tx.insert(billingOptions).values(values).returning();
    for (const option of written) {
        const previousAmount =
            comparison.find(({ cycle }) => cycle === option.cycle)?.previousAmount ?? null;
        if (previousAmount === option.amount) continue;
        await domainEventModel.insert({
            eventType: 'billing_option.price_set',
            entityType: 'billing_option',
            entityId: option.id,
            actorType: 'admin',
            actorId: actor.id,
            correlationId,
            changes: [
                { field: 'billing_option.amount', old: previousAmount, new: option.amount },
                { field: 'billing_option.cycle', new: option.cycle },
                { field: 'billing_option.plan_version_id', new: planVersionId },
                { field: 'billing_option.currency', new: 'ARS' }
            ],
            reason: null,
            tx
        });
    }
}
