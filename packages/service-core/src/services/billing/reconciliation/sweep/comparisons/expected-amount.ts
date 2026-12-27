import {
    and,
    billingOptions,
    type DrizzleClient,
    desc,
    domainEvent,
    eq,
    getDb,
    isNull,
    planMigrationSubscriptions,
    planMigrations,
    type SelectSubscription,
    subscriptionScheduledChanges
} from '@repo/db';
import { readAgreementAmount } from '../../../agreement/read-agreement-amount.ts';
import { type LivePromo, readLivePromos, readPromosInForceAt } from '../../../promo/live-promos.js';
import { composePromoAmount } from '../../../promo/promo-composition.js';
import {
    type AnchoredBillingOption,
    type BillingOptionReader,
    readAnchoredBillingOption
} from '../../../read-anchored-billing-option.js';
import { readAnchorInForceAt } from './applied-change-anchor.js';

export type ExpectedAmount =
    | {
          readonly kind: 'COMPARABLE';
          readonly amountMinor: number;
          readonly currency: string;
          readonly source:
              | 'ANCHORED'
              | 'SCHEDULED_CHANGE'
              | 'MIGRATION_DECIDED'
              | 'AGREEMENT_VERSION';
      }
    | {
          readonly kind: 'NOT_COMPARABLE';
          readonly reason: 'NOT_PRINCIPAL' | 'NO_ANCHOR' | 'VERSION_APPLYING' | 'NO_VERSION';
      };

/** The subscription columns the expected-amount calculation reads. */
export type PricedSubscriptionColumns = Pick<
    SelectSubscription,
    'id' | 'class' | 'planVersionId' | 'billingOptionId'
>;

/** What one expected-amount calculation reads about a subscription and when it is for. */
interface ExpectedAmountInput {
    readonly subscription: PricedSubscriptionColumns;
    readonly purpose:
        | { readonly kind: 'AUTHORIZATION' }
        | { readonly kind: 'PERIOD'; readonly chargeCreatedAt: Date };
    readonly executor?: DrizzleClient;
}

type ComparableAmount = Extract<ExpectedAmount, { kind: 'COMPARABLE' }>;

/**
 * An expected amount together with the billing option and promos that produced it. The amount of
 * an agreement comes from its version, which has neither.
 */
export type ExpectedAmountDetail =
    | (ComparableAmount & {
          readonly source: Exclude<ComparableAmount['source'], 'AGREEMENT_VERSION'>;
          readonly option: AnchoredBillingOption;
          readonly promos: readonly LivePromo[];
      })
    | (ComparableAmount & { readonly source: 'AGREEMENT_VERSION' })
    | Extract<ExpectedAmount, { kind: 'NOT_COMPARABLE' }>;

/**
 * The destination a decided `S37` amount mutation points at, while the row is
 * still `PENDIENTE` and no version change is queued yet.
 */
interface MigrationDecidedDestination {
    readonly targetPlanVersionId: string;
    readonly reason: string;
}

/**
 * AC:B11:9 and AC:B11:11: derives the amount to compare for authorization or
 * for a charge period. It must use the same calculation as the mutating writer.
 * AC:B9b:1 (HOS-1588) composes live promos through the shared promo arithmetic
 * and rounds once down; callers keep using this policy (B/14 §1.2). A period
 * charge composes the promos in force at the charge instant (HOS-2352).
 * An agreement payer (`ACUERDO`) is priced by its version and never by a promo (HOS-3579).
 */
export interface ExpectedAmountPolicy {
    expectedAmount(input: ExpectedAmountInput): Promise<ExpectedAmount>;
}

/** The policy plus the parts of its result, for readers that show them (HOS-3714). */
export interface DetailedExpectedAmountPolicy extends ExpectedAmountPolicy {
    expectedAmountDetail(input: ExpectedAmountInput): Promise<ExpectedAmountDetail>;
}

async function scheduledChange(subscriptionId: string, executor: DrizzleClient) {
    const [change] = await executor
        .select()
        .from(subscriptionScheduledChanges)
        .where(eq(subscriptionScheduledChanges.subscriptionId, subscriptionId))
        .limit(1);
    return change ?? null;
}

async function preservesPromo(
    change: NonNullable<Awaited<ReturnType<typeof scheduledChange>>>,
    executor: DrizzleClient
) {
    if (!change.planMigrationSubscriptionId) return false;
    const [migration] = await executor
        .select({ reason: planMigrations.reason })
        .from(planMigrationSubscriptions)
        .innerJoin(
            planMigrations,
            eq(planMigrations.id, planMigrationSubscriptions.planMigrationId)
        )
        .where(eq(planMigrationSubscriptions.id, change.planMigrationSubscriptionId))
        .limit(1);
    return migration?.reason === 'PRICE_INCREASE';
}

/**
 * Detects the `S37` window: a planned retirement mutation was decided for the
 * subscription's `PENDIENTE` scope row, and the version change is not queued
 * yet. Detection is keyed by the scope id the decision names, so a stale `S37`
 * decision for another row never matches.
 */
async function migrationDecidedDestination(input: {
    readonly subscriptionId: string;
    readonly executor: DrizzleClient;
}): Promise<MigrationDecidedDestination | null> {
    const [decision] = await input.executor
        .select({ changes: domainEvent.changes })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.entityType, 'subscription'),
                eq(domainEvent.entityId, input.subscriptionId),
                eq(domainEvent.eventType, 'subscription.amount_mutation_decided'),
                eq(domainEvent.reason, 'S37')
            )
        )
        .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.seq))
        .limit(1);
    if (!decision) return null;
    const pending = await input.executor
        .select({
            scopeId: planMigrationSubscriptions.id,
            targetPlanVersionId: planMigrations.targetPlanVersionId,
            reason: planMigrations.reason
        })
        .from(planMigrationSubscriptions)
        .innerJoin(
            planMigrations,
            eq(planMigrations.id, planMigrationSubscriptions.planMigrationId)
        )
        .where(
            and(
                eq(planMigrationSubscriptions.subscriptionId, input.subscriptionId),
                eq(planMigrationSubscriptions.status, 'PENDIENTE'),
                isNull(planMigrations.cancelledAt)
            )
        );
    const named = pending.find((row) =>
        decision.changes.some(
            (change) =>
                change.field === 'plan_migration_subscription.id' && change.new === row.scopeId
        )
    );
    return named ? { targetPlanVersionId: named.targetPlanVersionId, reason: named.reason } : null;
}

/** Reads the destination version's option for the anchored cycle. */
async function readDestinationOption(input: {
    readonly targetPlanVersionId: string;
    readonly cycle: string;
    readonly executor: DrizzleClient;
}): Promise<{
    readonly id: string;
    readonly planVersionId: string;
    readonly cycle: string;
    readonly amount: number;
    readonly currency: string;
} | null> {
    const [option] = await input.executor
        .select({
            id: billingOptions.id,
            planVersionId: billingOptions.planVersionId,
            cycle: billingOptions.cycle,
            amount: billingOptions.amount,
            currency: billingOptions.currency
        })
        .from(billingOptions)
        .where(
            and(
                eq(billingOptions.planVersionId, input.targetPlanVersionId),
                eq(billingOptions.cycle, input.cycle)
            )
        )
        .limit(1);
    return option ?? null;
}

/** Creates the expected-amount policy, including applicable live promo composition. */
export function createCutExpectedAmountPolicy(
    ports: { readonly reader?: BillingOptionReader; readonly executor?: DrizzleClient } = {}
): DetailedExpectedAmountPolicy {
    const policy: Pick<DetailedExpectedAmountPolicy, 'expectedAmountDetail'> = {
        async expectedAmountDetail({ subscription, purpose, executor: callExecutor }) {
            if (subscription.class === 'ACUERDO')
                return readAgreementAmount({
                    tx: callExecutor ?? ports.executor ?? getDb(),
                    payerSubscriptionId: subscription.id,
                    purpose
                });
            if (subscription.class !== 'PRINCIPAL')
                return { kind: 'NOT_COMPARABLE', reason: 'NOT_PRINCIPAL' };
            if (!subscription.planVersionId || !subscription.billingOptionId)
                return { kind: 'NOT_COMPARABLE', reason: 'NO_ANCHOR' };
            // Resolve the executor after the guards: a non-comparable row never touches the database.
            const executor = callExecutor ?? ports.executor ?? getDb();
            const reader =
                callExecutor || ports.executor
                    ? ({
                          async findByVersionAndId({ planVersionId, billingOptionId }) {
                              const [option] = await executor
                                  .select({
                                      id: billingOptions.id,
                                      planVersionId: billingOptions.planVersionId,
                                      cycle: billingOptions.cycle,
                                      amount: billingOptions.amount,
                                      currency: billingOptions.currency
                                  })
                                  .from(billingOptions)
                                  .where(
                                      and(
                                          eq(billingOptions.planVersionId, planVersionId),
                                          eq(billingOptions.id, billingOptionId)
                                      )
                                  )
                                  .limit(1);
                              return option ?? null;
                          }
                      } satisfies BillingOptionReader)
                    : ports.reader;
            const change = await scheduledChange(subscription.id, executor);
            const startsAt =
                change !== null &&
                (purpose.kind === 'AUTHORIZATION' ||
                    purpose.chargeCreatedAt.getTime() >= change.effectiveAt.getTime());
            const destination = startsAt ? change : null;
            // HOS-2345: a period charge made before an applied S38 change is priced
            // with the anchor that governed it, not with the one S38 moved to.
            const anchoredSubscription = (destination === null && purpose.kind === 'PERIOD'
                ? await readAnchorInForceAt({
                      subscriptionId: subscription.id,
                      at: purpose.chargeCreatedAt,
                      executor
                  })
                : null) ?? {
                planVersionId: subscription.planVersionId,
                billingOptionId: subscription.billingOptionId
            };
            const migration =
                destination === null && purpose.kind === 'AUTHORIZATION'
                    ? await migrationDecidedDestination({
                          subscriptionId: subscription.id,
                          executor
                      })
                    : null;

            let option: AnchoredBillingOption | null;
            if (destination) {
                option = await readAnchoredBillingOption({
                    subscription: {
                        planVersionId: destination.targetPlanVersionId,
                        billingOptionId: destination.targetBillingOptionId
                    },
                    ...(reader ? { reader } : {})
                });
            } else {
                const anchored = await readAnchoredBillingOption({
                    subscription: anchoredSubscription,
                    ...(reader ? { reader } : {})
                });
                option =
                    anchored && migration
                        ? await readDestinationOption({
                              targetPlanVersionId: migration.targetPlanVersionId,
                              cycle: anchored.cycle,
                              executor
                          })
                        : anchored;
            }
            if (!option) return { kind: 'NOT_COMPARABLE', reason: 'NO_ANCHOR' };

            // HOS-2352: a period charge is priced with the promos in force when it was
            // made, on every path. A downgrade or a retirement ends its promos at the
            // moment it is decided (`ended_at`), so the destination needs no promo fork
            // of its own and S38 applying the change cannot move the expected amount.
            // Authorization keeps today's state: it is what the provider charges next.
            const promos =
                purpose.kind === 'PERIOD'
                    ? await readPromosInForceAt({
                          subscriptionId: subscription.id,
                          at: purpose.chargeCreatedAt,
                          executor
                      })
                    : (
                            destination
                                ? await preservesPromo(destination, executor)
                                : migration
                                  ? migration.reason === 'PRICE_INCREASE'
                                  : true
                        )
                      ? await readLivePromos({ subscriptionId: subscription.id, executor })
                      : [];
            const composed = composePromoAmount({
                listAmountMinor: option.amount,
                promos: promos.map(({ discountKind, value }) => ({ discountKind, value }))
            });
            return {
                kind: 'COMPARABLE',
                amountMinor: composed.amountMinor,
                currency: option.currency,
                source: destination
                    ? 'SCHEDULED_CHANGE'
                    : migration
                      ? 'MIGRATION_DECIDED'
                      : 'ANCHORED',
                option,
                promos
            };
        }
    };
    return {
        ...policy,
        async expectedAmount(input) {
            const detail = await policy.expectedAmountDetail(input);
            if (detail.kind === 'NOT_COMPARABLE') return detail;
            const { kind, amountMinor, currency, source } = detail;
            return { kind, amountMinor, currency, source };
        }
    };
}
