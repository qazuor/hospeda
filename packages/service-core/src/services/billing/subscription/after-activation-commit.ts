import type { Clock, VerticalsForBilling } from '@repo/billing-verticals-contract';
import { billingOptions, eq, getDb, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { type VerticalEnum, VerticalEnumSchema } from '@repo/schemas';
import type { BillingFact } from '../facts/billing-fact-sink.js';
import { type BillingFactSink, emitBillingFact } from '../facts/billing-fact-sink.js';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports';
import { catchUpPromoExhaustion } from '../promo/promo-exhaustion-catch-up.js';
import {
    cancelInheritedTouristVips,
    type TouristVipInheritancePort
} from './cancel-inherited-tourist-vip.service';
import { applyKeepSelection, type SurplusStep } from './scheduled-change-surplus-step.js';
import type { BeforeCancelNotice } from './start-subscription.service';

const logger = createLogger('subscription-activation');

export interface AfterSubscriptionActivatedPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly touristVipInheritance?: TouristVipInheritancePort;
    readonly coverageNotices?: CoverageNotices;
    /** Applies what the owner chose to keep in a lower plan with another cycle (HOS-55, AC-16.8). */
    readonly surplusStep?: SurplusStep;
    readonly billingFacts?: BillingFactSink;
    readonly changeDirection?: VerticalsForBilling['changeDirection'];
    /** AC:B8b:8 (HOS-1579): settle a principal succession after activation commits. */
    readonly successionSettler?: (input: {
        readonly successorSubscriptionId: string;
    }) => Promise<unknown>;
}

/**
 * Keeps published what the owner chose when the successor just authorized is a lower plan with
 * another cycle (HOS-55, AC-16.8). The choice is read again here: `subscription` was read before the
 * activation. Runs once, because only the write that activated the row gets here, and never throws.
 */
async function applySuccessorKeepSelection(input: {
    readonly subscriptionId: string;
    readonly succeedsId: string | null;
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly surplusStep?: SurplusStep;
}): Promise<void> {
    const { subscriptionId, succeedsId, userId, vertical, surplusStep } = input;
    try {
        const [row] = await getDb()
            .select({ keepSelection: subscriptions.keepSelection })
            .from(subscriptions)
            .where(eq(subscriptions.id, subscriptionId))
            .limit(1);
        if (!row?.keepSelection) return;
        if (!succeedsId) {
            logger.warn(
                { subscriptionId },
                'Successor activated after its succession closed; its choice is not applied'
            );
            return;
        }
        const { keepSelection } = row;
        await applyKeepSelection({ subscriptionId, userId, vertical, keepSelection, surplusStep });
    } catch (error) {
        logger.error({ subscriptionId, error }, 'Successor choice could not be read');
    }
}

/** Runs the non-transactional S2 effects after activation has committed. */
export async function afterSubscriptionActivated(
    input: {
        readonly subscription: {
            readonly id: string;
            readonly class?: string;
            readonly userId: string | null;
            readonly vertical: string | null;
            readonly succeedsId: string | null;
        };
    },
    ports: AfterSubscriptionActivatedPorts
): Promise<{ readonly touristVipCancelled: number }> {
    const subscription = input.subscription;
    if (subscription.userId) {
        try {
            const [row] = await getDb()
                .select({ subscription: subscriptions, option: billingOptions })
                .from(subscriptions)
                .innerJoin(billingOptions, eq(subscriptions.billingOptionId, billingOptions.id))
                .where(eq(subscriptions.id, subscription.id))
                .limit(1);
            if (
                row?.subscription.class === 'PRINCIPAL' &&
                row.subscription.vertical &&
                row.subscription.planVersionId
            ) {
                const verticalFact = VerticalEnumSchema.safeParse(row.subscription.vertical);
                if (verticalFact.success) {
                    let predecessor: Extract<
                        BillingFact,
                        { kind: 'SUBSCRIPTION_ACTIVATED' }
                    >['predecessor'];
                    if (row.subscription.succeedsId) {
                        const [previous] = await getDb()
                            .select({ subscription: subscriptions, option: billingOptions })
                            .from(subscriptions)
                            .innerJoin(
                                billingOptions,
                                eq(subscriptions.billingOptionId, billingOptions.id)
                            )
                            .where(eq(subscriptions.id, row.subscription.succeedsId))
                            .limit(1);
                        if (previous?.subscription.planVersionId) {
                            let verdict:
                                | Awaited<ReturnType<NonNullable<typeof ports.changeDirection>>>
                                | undefined;
                            try {
                                verdict = await ports.changeDirection?.({
                                    fromPlanVersionId: previous.subscription.planVersionId,
                                    toPlanVersionId: row.subscription.planVersionId
                                });
                            } catch (error) {
                                logger.warn(
                                    { subscriptionId: subscription.id, error },
                                    'Plan change direction lookup failed; reporting lateral'
                                );
                            }
                            const direction =
                                verdict?.direction === 'UP'
                                    ? 'UPGRADE'
                                    : verdict?.direction === 'DOWN'
                                      ? 'DOWNGRADE'
                                      : 'LATERAL';
                            if (!ports.changeDirection)
                                logger.warn(
                                    { subscriptionId: subscription.id },
                                    'Change direction unavailable; reporting lateral plan change'
                                );
                            predecessor = {
                                planVersionId: previous.subscription.planVersionId,
                                cycle: previous.option.cycle as
                                    | 'monthly'
                                    | 'quarterly'
                                    | 'semiannual'
                                    | 'annual',
                                amountMinor: previous.option.amount,
                                direction
                            };
                        }
                    }
                    const fact = {
                        kind: 'SUBSCRIPTION_ACTIVATED' as const,
                        userId: subscription.userId,
                        vertical: verticalFact.data,
                        subscriptionId: subscription.id,
                        subscriptionClass: 'PRINCIPAL' as const,
                        actorKind: 'SYSTEM' as const,
                        planVersionId: row.subscription.planVersionId,
                        billingOptionId: row.option.id,
                        cycle: row.option.cycle as
                            | 'monthly'
                            | 'quarterly'
                            | 'semiannual'
                            | 'annual',
                        amountMinor: row.option.amount,
                        currency: row.option.currency as 'ARS',
                        predecessor,
                        occurredAt: ports.clock.now()
                    };
                    emitBillingFact({ sink: ports.billingFacts, fact });
                }
            }
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Activation analytics fact lookup failed after commit'
            );
        }
    }
    const vertical = VerticalEnumSchema.safeParse(subscription.vertical);
    if (subscription.userId && vertical.success) {
        await applySuccessorKeepSelection({
            subscriptionId: subscription.id,
            succeedsId: subscription.succeedsId,
            userId: subscription.userId,
            vertical: vertical.data,
            surplusStep: ports.surplusStep
        });
        try {
            await (ports.coverageNotices ?? unwiredCoverageNotices).emitCoverageChanged({
                userId: subscription.userId,
                vertical: vertical.data,
                sourceType: 'SUBSCRIPTION',
                change: subscription.succeedsId ? 'CHANGED' : 'ADDED'
            });
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Coverage changed notice failed after activation commit'
            );
        }
    } else {
        logger.error(
            { subscriptionId: subscription.id, vertical: subscription.vertical },
            'Activated subscription has no coverage subject to notify'
        );
    }

    // HOS-3104: a first charge credited before this activation left S30 undone.
    try {
        await catchUpPromoExhaustion({ subscriptionId: subscription.id }, ports);
    } catch (error) {
        logger.error(
            { subscriptionId: subscription.id, error },
            'Promo exhaustion catch-up failed after activation commit'
        );
    }

    let touristVipCancelled = 0;
    if (!subscription.userId || !ports.touristVipInheritance) {
        logger.warn(
            { subscriptionId: subscription.id, userId: subscription.userId },
            'Tourist VIP clause not wired; the window-expiry sweep retries'
        );
    } else {
        try {
            const result = await cancelInheritedTouristVips(
                { userId: subscription.userId },
                {
                    provider: ports.provider,
                    clock: ports.clock,
                    beforeCancelNotice: ports.beforeCancelNotice,
                    touristVipInheritance: ports.touristVipInheritance,
                    coverageNotices: ports.coverageNotices,
                    billingFacts: ports.billingFacts
                }
            );
            touristVipCancelled = result.cancelled;
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Inherited Tourist VIP cancellation will be retried'
            );
        }
    }
    let subscriptionClass = subscription.class;
    if (!subscriptionClass && ports.successionSettler) {
        try {
            const [row] = await getDb()
                .select({ class: subscriptions.class })
                .from(subscriptions)
                .where(eq(subscriptions.id, subscription.id))
                .limit(1);
            subscriptionClass = row?.class;
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Subscription class lookup failed after commit'
            );
        }
    }
    if (subscriptionClass === 'PRINCIPAL' && ports.successionSettler) {
        try {
            await ports.successionSettler({ successorSubscriptionId: subscription.id });
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Succession settlement failed after commit'
            );
        }
    }
    return { touristVipCancelled };
}
