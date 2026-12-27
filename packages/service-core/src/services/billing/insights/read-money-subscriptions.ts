import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    ne,
    plans,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { AdminSubscriptionStatusSchema } from '@repo/schemas';
import { notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';

/** The statuses the money readers may ask for; the stored vocabulary. */
export type MoneySubscriptionStatus = z.infer<typeof AdminSubscriptionStatusSchema>;

const inputSchema = z.strictObject({
    statuses: z
        .array(AdminSubscriptionStatusSchema)
        .min(1)
        .max(AdminSubscriptionStatusSchema.options.length),
    includeInternal: z.boolean().optional(),
    executor: z.custom<DrizzleClient>().optional()
});

/**
 * One row of the shared money population (HOS-3713, AC-F7a-1.5/1.6): a
 * non-tombstone subscription with its payer and plan display columns. Amounts
 * do not live here; pricing is `priceSubscriptions`'s job, which takes its own
 * narrower `MoneySubscription`.
 */
export type MoneySubscriptionRow = {
    readonly id: string;
    readonly userId: string | null;
    readonly vertical: string | null;
    readonly class: string;
    readonly status: string;
    readonly paymentMethod: string | null;
    readonly planVersionId: string | null;
    readonly billingOptionId: string | null;
    readonly nextChargeAt: Date | null;
    /** The payer is a team account. Totals never ask for these rows. */
    readonly internal: boolean;
    readonly graceStartedAt: Date | null;
    readonly graceEndsAt: Date | null;
    readonly planId: string | null;
    readonly plan: string | null;
};

/** The successor states that keep the predecessor out of the money population. */
const SUCCESSION_SUCCESSOR_STATUSES = ['ACTIVE', 'GRACE_PERIOD'] as const;

/**
 * Reads the population every business number counts (HOS-3713, T2): INNER JOIN
 * `users`, without tombstones, without the old side of a succession whose new
 * row already charges, and — unless asked — without internal accounts. Deleted
 * accounts stay in: their subscription keeps charging. `vertical` may be null
 * (an agreement's payer) and is not filtered.
 *
 * Lists pass `includeInternal: true` to see internal rows marked; cards, MRR,
 * month, projection and movement never do, mirroring
 * `UserModel.getAdminStats`. The succession exclusion only needs to run while
 * the succession is open: its close clears `succeedsId` and leaves
 * `succeededById` behind.
 *
 * @param input - The statuses that count, whether internal accounts come in,
 *   and an optional transaction.
 * @returns One row per subscription in the population, always.
 */
export async function readMoneySubscriptions(input: {
    readonly statuses: readonly MoneySubscriptionStatus[];
    readonly includeInternal?: boolean;
    readonly executor?: DrizzleClient;
}): Promise<readonly MoneySubscriptionRow[]> {
    const { statuses, includeInternal = false, executor } = inputSchema.parse(input);
    const db = executor ?? getDb();
    const successor = alias(subscriptions, 'money_successor');

    const rows = await db
        .select({
            id: subscriptions.id,
            userId: subscriptions.userId,
            vertical: subscriptions.vertical,
            class: subscriptions.class,
            status: subscriptions.status,
            paymentMethod: subscriptions.paymentMethod,
            planVersionId: subscriptions.planVersionId,
            billingOptionId: subscriptions.billingOptionId,
            nextChargeAt: subscriptions.nextChargeAt,
            internal: users.isInternalAccount,
            graceStartedAt: subscriptions.graceStartedAt,
            graceEndsAt: subscriptions.graceEndsAt,
            planId: planVersions.planId,
            plan: plans.name
        })
        .from(subscriptions)
        .innerJoin(users, eq(users.id, subscriptions.userId))
        .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .leftJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(
                ne(subscriptions.class, 'LAPIDA'),
                includeInternal ? undefined : eq(users.isInternalAccount, false),
                inArray(subscriptions.status, [...statuses]),
                notExists(
                    db
                        .select({ id: successor.id })
                        .from(successor)
                        .where(
                            and(
                                eq(successor.succeedsId, subscriptions.id),
                                inArray(successor.status, [...SUCCESSION_SUCCESSOR_STATUSES])
                            )
                        )
                )
            )
        );
    return rows;
}
