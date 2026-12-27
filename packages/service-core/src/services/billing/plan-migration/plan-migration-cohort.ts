import {
    and,
    asc,
    billingOptions,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    ne,
    planMigrationSubscriptions,
    planMigrations,
    sql,
    subscriptionScheduledChanges,
    subscriptions,
    users
} from '@repo/db';
import type { BillingCycle } from '@repo/schemas';

/** Exactly the five subscription states reached by action 17. */
export const PLAN_MIGRATION_COHORT_STATUSES = [
    'PENDING_AUTHORIZATION',
    'ACTIVE',
    'GRACE_PERIOD',
    'PAUSED',
    'SUSPENDED'
] as const;

/** One principal customer anchored to the source version. */
export interface PlanMigrationCohortRow {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly customerName: string | null;
    readonly customerEmail: string;
    readonly billingOptionId: string;
    readonly cycle: BillingCycle;
    readonly nextChargeAt: Date | null;
    readonly status: (typeof PLAN_MIGRATION_COHORT_STATUSES)[number];
    /**
     * True when the subscription is already spoken for by a plan migration: either a
     * live (non-cancelled) PENDIENTE/PARA_RESOLVER participation, or ANY queued entry in
     * `subscription_scheduled_change` (HOS-2310). The queue persists after a migration
     * applies, so the queue check is what keeps an applied migration's customer out of a
     * re-inclusion and honours a pending client change too.
     */
    readonly alreadyInMigration: boolean;
    /**
     * True when the customer holds a live AGREEMENT child in vertical `tourist`
     * (`LIVE_SUBSCRIPTION_STATUSES`). Read as a correlated EXISTS so the S37
     * exclusion classifiers can refuse a VIP-inheriting target (D26, AC-7.10).
     */
    readonly hasAgreementTouristChild: boolean;
}

/** Read the stable, principal-only cohort and any live migration conflicts. */
export async function readPlanMigrationCohort(args: {
    readonly sourcePlanVersionId: string;
    readonly tx?: DrizzleClient;
}): Promise<readonly PlanMigrationCohortRow[]> {
    const db = args.tx ?? getDb();
    const rows = await db
        .select({
            subscriptionId: subscriptions.id,
            userId: users.id,
            customerName: users.displayName,
            customerEmail: users.email,
            billingOptionId: billingOptions.id,
            cycle: billingOptions.cycle,
            nextChargeAt: subscriptions.nextChargeAt,
            status: subscriptions.status,
            alreadyInMigration: sql<boolean>`EXISTS (
            SELECT 1 FROM ${planMigrationSubscriptions} pms
            JOIN ${planMigrations} pm ON pm.id = pms.plan_migration_id
            WHERE pms.subscription_id = ${subscriptions.id}
              AND pms.status IN ('PENDIENTE', 'PARA_RESOLVER')
              AND pm.cancelled_at IS NULL
        ) OR EXISTS (
            SELECT 1 FROM ${subscriptionScheduledChanges} ssc
            WHERE ssc.subscription_id = ${subscriptions.id}
        )`,
            hasAgreementTouristChild: sql<boolean>`EXISTS (
            SELECT 1 FROM subscription child
            WHERE child.user_id = ${subscriptions.userId}
              AND child.payment_method = 'AGREEMENT'
              AND child.vertical = 'tourist'
              AND child.status IN (${sql.join(
                  LIVE_SUBSCRIPTION_STATUSES.map((status) => sql`${status}`),
                  sql`, `
              )})
        )`
        })
        .from(subscriptions)
        .innerJoin(users, eq(users.id, subscriptions.userId))
        .innerJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
        .where(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                ne(subscriptions.paymentMethod, 'AGREEMENT'),
                eq(subscriptions.planVersionId, args.sourcePlanVersionId),
                inArray(subscriptions.status, [...PLAN_MIGRATION_COHORT_STATUSES])
            )
        )
        .orderBy(asc(subscriptions.id));
    return rows.map((row) => ({
        ...row,
        cycle: row.cycle as BillingCycle,
        status: row.status as PlanMigrationCohortRow['status']
    }));
}
