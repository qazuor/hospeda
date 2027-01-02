import { coveredPeriods, type DrizzleClient, eq, gte, sql, subscriptions, trials } from '@repo/db';
import { and, exists, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

/**
 * Which covered periods show that a trial was followed by money (HOS-3768): a period of the
 * customer's own principal in the trial's vertical, or of the agreement payer that pays a child of
 * that customer in that vertical, credited since the child joined. Both count only since the trial
 * started. Only money leaves a `covered_period`.
 *
 * To be used in a subquery over `coveredPeriods` inner joined to `subscriptions`, correlated with
 * an outer `trials` row. The child is reached through EXISTS, so no period is ever repeated.
 */
export function trialPaidPeriodCondition({ db }: { readonly db: DrizzleClient }): SQL | undefined {
    const child = alias(subscriptions, 'agreement_child');
    return and(
        gte(coveredPeriods.creditedAt, trials.startedAt),
        or(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.userId, trials.userId),
                eq(subscriptions.vertical, trials.vertical)
            ),
            exists(
                db
                    .select({ one: sql`1` })
                    .from(child)
                    .where(
                        and(
                            eq(child.payerSubscriptionId, subscriptions.id),
                            eq(child.userId, trials.userId),
                            eq(child.vertical, trials.vertical),
                            gte(coveredPeriods.creditedAt, child.createdAt)
                        )
                    )
            )
        )
    );
}
