import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    domainEvent,
    eq,
    getDb,
    isNull,
    promoRedemptionCharges,
    promoRedemptions,
    sql
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { runS30 } from './promo-exhaustion.service.js';

const logger = createLogger('promo-exhaustion-catch-up');

/**
 * HOS-3104 (lie M6, notices out of order): S30 after an activation.
 *
 * P1 spends a promo on a credited charge and runs S30 after its commit. When the
 * first charge is credited while the row is still `PENDING_AUTHORIZATION` (the
 * charge notice beat the authorization notice), S30 answers `NOT_APPLICABLE`
 * (`SUBSCRIPTION_STATE`) and records nothing, and nothing ran it again: the
 * preapproval kept the discounted amount forever. Now that a promo can sit on a
 * pending row from the checkout, S2 runs this after its commit.
 *
 * It runs S30 for every redemption of the subscription that a charge exhausted
 * (counter at 0, NOT ended by a writer, at least one ledger row) and for which
 * no S30 decision was ever recorded (`subscription.amount_mutation_decided`,
 * reason `S30`, correlation = the redemption id). That makes it idempotent: a
 * second activation, a replay, or a P1 whose own S30 already ran find the
 * decision and do nothing. S30 itself re-checks the state under the row lock.
 *
 * Whichever of P1 and S2 commits last sees the other: S30 after a credit reads
 * the status after that commit, and this runs after the activation commit.
 *
 * @returns How many S30 runs it started
 */
export async function catchUpPromoExhaustion(
    input: { readonly subscriptionId: string },
    ports: { readonly provider: PaymentProvider; readonly clock: Clock }
): Promise<{ readonly ran: number }> {
    const exhausted = await getDb()
        .select({ id: promoRedemptions.id })
        .from(promoRedemptions)
        .where(
            and(
                eq(promoRedemptions.subscriptionId, input.subscriptionId),
                eq(promoRedemptions.remainingCharges, 0),
                isNull(promoRedemptions.endedAt),
                sql`exists (select 1 from ${promoRedemptionCharges} where ${promoRedemptionCharges.redemptionId} = ${promoRedemptions.id})`,
                sql`not exists (select 1 from ${domainEvent} where ${domainEvent.entityType} = 'subscription' and ${domainEvent.entityId} = ${input.subscriptionId} and ${domainEvent.eventType} = 'subscription.amount_mutation_decided' and ${domainEvent.reason} = 'S30' and ${domainEvent.correlationId} = ${promoRedemptions.id})`
            )
        );
    let ran = 0;
    for (const redemption of exhausted) {
        const result = await runS30(
            { subscriptionId: input.subscriptionId, redemptionId: redemption.id },
            ports
        );
        ran++;
        logger.info(
            { subscriptionId: input.subscriptionId, redemptionId: redemption.id, result },
            'S30 caught up after activation'
        );
    }
    return { ran };
}
