/**
 * Shared fixtures of the HOS-2780 PR 5 backfill suites: subscriptions written with raw
 * SQL, S38 events written by hand, and the read-back of stored events by natural key.
 */
import {
    asc,
    DomainEventModel,
    type DrizzleClient,
    inArray,
    integrationEvents,
    integrationFacts,
    sql
} from '@repo/db';
import {
    type IntegrationBackfillRestriction,
    runIntegrationBackfill
} from '../../../src/services/integration';
import { insertPlan, production } from './integration-translators.kit';

/** A plan version and billing option pair. */
export interface Pair {
    readonly planVersionId: string;
    readonly billingOptionId: string;
}

/** A monthly plan and its annual option: the two pairs of one plan. */
export async function insertPairs(
    tx: DrizzleClient
): Promise<{ readonly a: Pair; readonly b: Pair }> {
    const plan = await insertPlan(tx);
    const option = await tx.execute<{ id: string }>(
        sql`INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
            VALUES (${plan.planVersionId}, 'annual', 1500000, 'ARS') RETURNING id`
    );
    return {
        a: { planVersionId: plan.planVersionId, billingOptionId: plan.billingOptionId },
        b: { planVersionId: plan.planVersionId, billingOptionId: String(option.rows[0]?.id) }
    };
}

/** Inserts a PRINCIPAL card subscription with raw SQL; returns its id. */
export async function insertSubscription(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly pair: Pair;
    readonly status: string;
    readonly createdAt?: Date;
    readonly succeedsId?: string;
}): Promise<string> {
    const createdAt = input.createdAt ?? new Date();
    const result = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO subscription (user_id, vertical, payment_method, status, class,
                plan_version_id, billing_option_id, succeeds_id, created_at)
            VALUES (${input.userId}, 'accommodation', 'CARD', ${input.status}, 'PRINCIPAL',
                    ${input.pair.planVersionId}, ${input.pair.billingOptionId},
                    ${input.succeedsId ?? null}, ${createdAt})
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

/** Writes an S38 event by hand, as S38 records it (D-15, D-16). */
export async function insertS38Event(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly from: Pair;
    readonly to: Pair;
    readonly effectiveAt: Date;
    readonly txid?: string;
    /** When S38 applied it; defaults to `effectiveAt` (S38 may run later than that). */
    readonly occurredAt?: Date;
}): Promise<void> {
    await new DomainEventModel().insert({
        eventType: 'subscription.scheduled_change_applied',
        entityType: 'subscription',
        entityId: input.subscriptionId,
        actorType: 'job',
        correlationId: input.subscriptionId,
        reason: 'S38',
        occurredAt: input.occurredAt ?? input.effectiveAt,
        changes: [
            {
                field: 'plan_version_id',
                old: input.from.planVersionId,
                new: input.to.planVersionId
            },
            {
                field: 'billing_option_id',
                old: input.from.billingOptionId,
                new: input.to.billingOptionId
            },
            { field: 'effective_at', new: input.effectiveAt.toISOString() },
            ...(input.txid ? [{ field: 'txid', new: input.txid }] : [])
        ],
        tx: input.tx
    });
}

/**
 * Deletes the captured facts of these rows, as if the relay had translated them long
 * ago (or the rows predate the capture). A rolled-back test transaction writes its rows'
 * facts in that same transaction, where the relay can never read them (their txid is
 * not below the snapshot's xmin), and the backfill leaves any row that still has a
 * fact to the live relay: without this, every row of such a test would be deferred.
 */
export async function settleFacts(input: {
    readonly tx: DrizzleClient;
    readonly rowIds: readonly string[];
}): Promise<void> {
    if (input.rowIds.length === 0) return;
    await input.tx
        .delete(integrationFacts)
        .where(inArray(integrationFacts.rowId, [...input.rowIds]));
}

/**
 * Runs the production backfill restricted to `restrictTo`. Inside a rolled-back
 * transaction it first settles the facts of the restricted rows ({@link settleFacts});
 * pass `keepFacts` to leave them pending. On committed data (no `tx`) nothing is
 * settled: the backfill drains the facts itself.
 */
export async function backfill(input: {
    readonly tx?: DrizzleClient;
    readonly restrictTo: IntegrationBackfillRestriction;
    readonly dryRun?: boolean;
    readonly chunkSize?: number;
    readonly keepFacts?: boolean;
    /** Pause between committed chunks; 0 unless a case measures it. */
    readonly chunkPauseMs?: number;
    readonly sleep?: (ms: number) => Promise<void>;
}) {
    if (input.tx && !input.keepFacts) {
        await settleFacts({
            tx: input.tx,
            rowIds: Object.values(input.restrictTo).flatMap((ids) => ids ?? [])
        });
    }
    return runIntegrationBackfill({
        ...production,
        dryRun: input.dryRun ?? false,
        restrictTo: input.restrictTo,
        ...(input.tx ? { tx: input.tx } : {}),
        ...(input.chunkSize ? { chunkSize: input.chunkSize } : {}),
        chunkPauseMs: input.chunkPauseMs ?? 0,
        ...(input.sleep ? { sleep: input.sleep } : {})
    });
}

/** Every stored event that names one of these entities in its natural key, in `seq` order. */
export async function storedEventsOf(input: {
    readonly tx: DrizzleClient;
    readonly ids: readonly string[];
}) {
    const rows = await input.tx
        .select({
            seq: integrationEvents.seq,
            type: integrationEvents.type,
            naturalKey: integrationEvents.naturalKey,
            occurredAt: integrationEvents.occurredAt,
            historical: integrationEvents.historical,
            data: integrationEvents.data
        })
        .from(integrationEvents)
        .where(
            sql`${integrationEvents.naturalKey} ~ ${input.ids.map((id) => `:${id}(:|$)`).join('|')}`
        )
        .orderBy(asc(integrationEvents.seq));
    return rows;
}
