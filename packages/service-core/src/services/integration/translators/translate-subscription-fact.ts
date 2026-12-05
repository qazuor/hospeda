import type {
    IntegrationEventSubject,
    IntegrationPlanChangeDirection,
    IntegrationPlanRef,
    SubscriptionCreatedData,
    SubscriptionStatusChangedData
} from '@repo/schemas';
import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import type {
    IntegrationEventDraft,
    IntegrationFact,
    IntegrationTranslator
} from '../integration-translator.types';
import { billingSubject, buildPlanRef } from './billing-values';
import { factDate, factString } from './fact-values';
import type { IntegrationReadPort } from './integration-read-port';

type SubscriptionStatus = SubscriptionStatusChangedData['to'];

/** The `PlanRef` of a pair, list amount as of the fact (spec 7.4). */
async function planRefOf(input: {
    readonly read: IntegrationReadPort;
    readonly fact: IntegrationFact;
    readonly planVersionId: string;
    readonly billingOptionId: string;
}): Promise<IntegrationPlanRef> {
    const option = await input.read.readPlanOption({
        planVersionId: input.planVersionId,
        billingOptionId: input.billingOptionId,
        asOfFactId: input.fact.id
    });
    if (!option) {
        throw new IntegrationFactUndecidedError({
            code: 'SUBSCRIPTION_PLAN_OPTION_MISSING',
            detail: `subscription ${input.fact.rowId}`
        });
    }
    return buildPlanRef({ option });
}

/** `subscription.created` for an INSERT (a `PRINCIPAL` sells a plan, a `COMPLEMENTO` an addon). */
async function createdDraft(input: {
    readonly read: IntegrationReadPort;
    readonly fact: IntegrationFact;
    readonly subject: IntegrationEventSubject;
    readonly subscriptionClass: 'PRINCIPAL' | 'COMPLEMENTO';
}): Promise<IntegrationEventDraft | null> {
    const { read, fact } = input;
    const subscriptionId = fact.rowId;
    const status = factString({ row: fact.new, column: 'status' });
    const paymentMethod = factString({ row: fact.new, column: 'payment_method' });
    if (status === null || (paymentMethod !== 'CARD' && paymentMethod !== 'MANUAL')) return null;
    // The row's own `created_at` (a capture key), never the capture instant: the
    // backfill rebuilds the same `occurredAt` from the row.
    const createdAt = factDate({ row: fact.new, column: 'created_at' });
    if (!createdAt) {
        throw new IntegrationFactUndecidedError({
            code: 'SUBSCRIPTION_WITHOUT_CREATION_INSTANT',
            detail: `subscription ${subscriptionId}`
        });
    }
    const chain = await read.readChain({ subscriptionId });

    let plan: IntegrationPlanRef | null = null;
    let addon: SubscriptionCreatedData['addon'] = null;
    if (input.subscriptionClass === 'PRINCIPAL') {
        const planVersionId = factString({ row: fact.new, column: 'plan_version_id' });
        const billingOptionId = factString({ row: fact.new, column: 'billing_option_id' });
        if (planVersionId === null || billingOptionId === null) return null;
        plan = await planRefOf({ read, fact, planVersionId, billingOptionId });
    } else {
        const complement = await read.readComplementAddon({
            subscriptionId,
            asOfFactId: fact.id
        });
        if (!complement) {
            throw new IntegrationFactUndecidedError({
                code: 'COMPLEMENT_WITHOUT_ADDON',
                detail: `subscription ${subscriptionId}`
            });
        }
        addon = {
            addonId: complement.addonId,
            slug: complement.slug,
            name: complement.name,
            chargeKind: complement.chargeKind as 'UNA_VEZ' | 'PERIODICO',
            cycle: complement.cycle,
            priceMinor: complement.price
        };
    }
    return {
        type: 'subscription.created',
        occurredAt: createdAt,
        subject: input.subject,
        naturalKey: `subscription.created:${subscriptionId}`,
        data: {
            subscriptionId,
            class: input.subscriptionClass,
            chainId: chain.rootId,
            succeedsSubscriptionId: factString({ row: fact.new, column: 'succeeds_id' }),
            plan,
            addon,
            paymentMethod,
            status: status as SubscriptionStatus
        }
    };
}

/**
 * The `direction` of one `subscription.plan_changed` (contract v1 addendum, HOS-2780).
 *
 * - `plan_migration` when the change was applied by S38 from a plan migration Hospeda
 *   launched: the `subscription.scheduled_change_applied` event of the change records
 *   a non-null `plan_migration_subscription_id` (D-15). Decided FIRST, over
 *   `cycle_change` and `changeDirection`: a `PRICE_INCREASE` migration that keeps plan
 *   and cycle, and one that also moves the cycle, are both `plan_migration`. Events
 *   written before D-15 lack the field and get the rules below; no heuristic over
 *   `plan_migration_subscription` rows (owner, 2026-12-05). A succession is never a
 *   migration (the caller passes `appliedByMigration: false`).
 * - `cycle_change` when the subscriber stays on the same plan and only the billing
 *   cycle changes: `from.planId === to.planId` AND `from.cycleMonths !== to.cycleMonths`
 *   (e.g. Pro monthly → Pro annual, or back). Decided BEFORE `changeDirection`, so a
 *   cycle-only change never needs that dependency. The plan version may differ: a
 *   subscriber on an older version moving to the current version's annual option is
 *   still a cycle change of the same plan.
 * - Otherwise the verticals' own verdict (`changeDirection`) on the two plan versions,
 *   the one billing routes by: `upgrade` or `downgrade`.
 */
async function planChangeDirectionOf(input: {
    readonly read: IntegrationReadPort;
    readonly from: IntegrationPlanRef;
    readonly to: IntegrationPlanRef;
    readonly appliedByMigration: boolean;
}): Promise<IntegrationPlanChangeDirection> {
    const { from, to } = input;
    if (input.appliedByMigration) return 'plan_migration';
    if (from.planId === to.planId && from.cycleMonths !== to.cycleMonths) return 'cycle_change';
    return input.read.readChangeDirection({
        fromPlanVersionId: from.planVersionId,
        toPlanVersionId: to.planVersionId
    });
}

/** One `subscription.plan_changed` (contract v1, event 8). */
async function planChangedDraft(input: {
    readonly read: IntegrationReadPort;
    readonly fact: IntegrationFact;
    readonly subject: IntegrationEventSubject;
    readonly chainId: string;
    readonly fromSubscriptionId: string;
    readonly toSubscriptionId: string;
    readonly from: { readonly planVersionId: string; readonly billingOptionId: string };
    readonly to: { readonly planVersionId: string; readonly billingOptionId: string };
    readonly effectiveAt: Date;
    /** The change was applied by S38 from a plan migration (D-15). */
    readonly appliedByMigration: boolean;
}): Promise<IntegrationEventDraft> {
    const { read, fact } = input;
    const from = await planRefOf({ read, fact, ...input.from });
    const to = await planRefOf({ read, fact, ...input.to });
    const direction = await planChangeDirectionOf({
        read,
        from,
        to,
        appliedByMigration: input.appliedByMigration
    });
    return {
        type: 'subscription.plan_changed',
        occurredAt: input.effectiveAt,
        subject: input.subject,
        naturalKey: `subscription.plan_changed:${input.toSubscriptionId}:${input.to.planVersionId}:${input.effectiveAt.toISOString()}`,
        data: {
            chainId: input.chainId,
            direction,
            fromSubscriptionId: input.fromSubscriptionId,
            toSubscriptionId: input.toSubscriptionId,
            from,
            to,
            effectiveAt: input.effectiveAt.toISOString()
        }
    };
}

/** The plan version and billing option pair of one side of a fact, or null. */
function pairOf(
    row: IntegrationFact['old']
): { readonly planVersionId: string; readonly billingOptionId: string } | null {
    const planVersionId = factString({ row, column: 'plan_version_id' });
    const billingOptionId = factString({ row, column: 'billing_option_id' });
    return planVersionId && billingOptionId ? { planVersionId, billingOptionId } : null;
}

/**
 * Translates a `subscription` fact (HOS-2780 spec 7.3, 8.2; contract v1 events 6 to 8).
 *
 * A `LAPIDA` never produces `subscription.*` (AC-7): only `PRINCIPAL` and `COMPLEMENTO`
 * rows are translated. Partner subscriptions emit like any other (AC-13a).
 *
 * - INSERT → `subscription.created` at the row's `created_at`, with `chainId` and
 *   `succeedsSubscriptionId` (the successor of an open succession carries
 *   `succeeds_id`). An INSERT fact without `created_at` is refused
 *   (`SUBSCRIPTION_WITHOUT_CREATION_INSTANT`), never dated with the capture instant.
 * - `status` changed → `subscription.status_changed`, with the row's
 *   `cancellation_reason` and `service_ends_at` captured in the same fact.
 * - `subscription.plan_changed`, exactly once per real change, at the write that
 *   makes the change final:
 *   - a succession (S2 creates the successor, S18 closes it) → when S18 sets the
 *     predecessor's `succeeded_by_id`: from = this row, to = the successor. Not at
 *     the successor's INSERT: an open succession can still be cut (S31 abandons or
 *     cancels the successor and the predecessor lives on), which is not a plan
 *     change. `effectiveAt` is the predecessor's `succeeded_at`, the close instant
 *     S18 writes in the same UPDATE (D-14), so the backfill rebuilds the same natural
 *     key from the row. The successor's plan (`to`) is the anchor in force at that same
 *     `succeeded_at` (`readAnchorAt`), never at the capture instant. A close fact without
 *     it is refused (`SUCCESSION_WITHOUT_CLOSE_INSTANT`), never dated with the capture
 *     instant;
 *   - a queued change applied by S38 (`plan_version_id` / `billing_option_id` moved
 *     on the same row; downgrades, price-increase and retirement migrations) → from =
 *     to = this row, `effectiveAt` = the change's recorded `effective_at`. The change
 *     is the S38 event whose recorded `txid` is this fact's (D-16); an event written
 *     before D-16 is used only when it is the sole one onto the pair, and several are
 *     refused (`APPLIED_CHANGE_AMBIGUOUS`), never resolved to the latest. With no S38
 *     event at all (the seed's raw-SQL reanchor) the capture instant stands in.
 *   `direction` is `plan_migration` when S38 applied a plan migration's change (D-15),
 *   else `cycle_change` when the plan stays and only the cycle changes, else the
 *   verticals' own verdict (`changeDirection`), the one billing itself routes by (see
 *   `planChangeDirectionOf`). The row's write path alone does not imply it (a
 *   cross-cycle downgrade is a succession; a subscriber's downgrade also goes through
 *   S38).
 */
export const translateSubscriptionFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    const subscriptionClass = factString({ row: fact.new, column: 'class' });
    if (subscriptionClass !== 'PRINCIPAL' && subscriptionClass !== 'COMPLEMENTO') return [];
    const subject = billingSubject({
        userId: factString({ row: fact.new, column: 'user_id' }),
        vertical: factString({ row: fact.new, column: 'vertical' })
    });
    if (!subject) return [];
    const subscriptionId = fact.rowId;

    if (fact.op === 'INSERT') {
        const draft = await createdDraft({ read, fact, subject, subscriptionClass });
        return draft ? [draft] : [];
    }

    const drafts: IntegrationEventDraft[] = [];
    const chainId = (await read.readChain({ subscriptionId })).rootId;

    const from = factString({ row: fact.old, column: 'status' });
    const to = factString({ row: fact.new, column: 'status' });
    if (from !== null && to !== null && from !== to) {
        drafts.push({
            type: 'subscription.status_changed',
            occurredAt: fact.capturedAt,
            subject,
            naturalKey: `subscription.status_changed:${subscriptionId}:${from}:${to}:${fact.txid}:${fact.id}`,
            data: {
                subscriptionId,
                chainId,
                from: from as SubscriptionStatus,
                to: to as SubscriptionStatus,
                cancellationReason: factString({ row: fact.new, column: 'cancellation_reason' }),
                serviceEndsAt:
                    factDate({ row: fact.new, column: 'service_ends_at' })?.toISOString() ?? null
            }
        });
    }

    const previousPair = pairOf(fact.old);
    const currentPair = pairOf(fact.new);
    if (
        previousPair &&
        currentPair &&
        (previousPair.planVersionId !== currentPair.planVersionId ||
            previousPair.billingOptionId !== currentPair.billingOptionId)
    ) {
        // The S38 event of THIS fact's transaction (D-16), never merely the latest
        // event onto the pair: a row back on a pair it held before has several.
        const applied = await read.readAppliedChange({
            subscriptionId,
            ...currentPair,
            factTxid: fact.txid
        });
        drafts.push(
            await planChangedDraft({
                read,
                fact,
                subject,
                chainId,
                fromSubscriptionId: subscriptionId,
                toSubscriptionId: subscriptionId,
                from: previousPair,
                to: currentPair,
                effectiveAt: applied?.effectiveAt ?? fact.capturedAt,
                appliedByMigration: (applied?.planMigrationSubscriptionId ?? null) !== null
            })
        );
    }

    const successorBefore = factString({ row: fact.old, column: 'succeeded_by_id' });
    const successorId = factString({ row: fact.new, column: 'succeeded_by_id' });
    if (successorBefore === null && successorId !== null && currentPair) {
        const succeededAt = factDate({ row: fact.new, column: 'succeeded_at' });
        if (!succeededAt) {
            throw new IntegrationFactUndecidedError({
                code: 'SUCCESSION_WITHOUT_CLOSE_INSTANT',
                detail: `subscription ${subscriptionId}`
            });
        }
        // The successor's plan as it stood at the close instant, not at the capture:
        // the backfill rebuilds the same `to` from the stored `succeeded_at` (D-14).
        const successorPair = await read.readAnchorAt({
            subscriptionId: successorId,
            at: succeededAt
        });
        if (!successorPair) {
            throw new IntegrationFactUndecidedError({
                code: 'SUCCESSOR_WITHOUT_PLAN',
                detail: `subscription ${successorId}`
            });
        }
        drafts.push(
            await planChangedDraft({
                read,
                fact,
                subject,
                chainId,
                fromSubscriptionId: subscriptionId,
                toSubscriptionId: successorId,
                from: currentPair,
                to: successorPair,
                effectiveAt: succeededAt,
                appliedByMigration: false
            })
        );
    }
    return drafts;
};
