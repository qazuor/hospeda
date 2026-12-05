/**
 * Database helpers of the HOS-2780 billing read port (spec 7.4, 7.5, 7.13): the value
 * of a mutable row as of one fact, the succession chain rows of a subscription, and
 * the payment a chargeback mark names in its opening event. Split
 * out of `integration-billing-read-port.ts` so the port stays a list of reads.
 */
import {
    and,
    asc,
    type DrizzleClient,
    domainEvent,
    eq,
    gt,
    inArray,
    integrationFacts,
    or,
    sql,
    subscriptions
} from '@repo/db';
import type { IntegrationCapturedTableName } from '@repo/schemas';
import type { IntegrationChainRow } from './billing-values';
import type { FactRow } from './fact-values';

/** Deepest succession chain walked (a chain is a handful of rows; this bounds a cycle). */
const MAX_CHAIN_STEPS = 64;

/**
 * The `old` side of the first UPDATE fact of one captured row whose id is greater than
 * `afterFactId`, or null when there is none.
 *
 * **Why this makes a live read exact (spec 7.4, R-6).** A translator runs up to one
 * relay cycle after its fact committed, so a live read of a mutable row (a billing
 * option amount) may already include a change committed afterwards. Every committed
 * change of a captured row left an UPDATE fact whose `old` carries the row's watched
 * and key columns just before it, and a fact stays in `integration_fact` until its own
 * relay run deletes it. So "the row as of fact F" is the `old` of the first fact of
 * that row ordered after F, and the live row when there is none.
 *
 * **The order is the fact id, over the whole table, not the batch.** The batch is in
 * `(txid, id)` order, which is transaction START order, and it holds only the facts
 * below the current xmin: a price change committed by a transaction above the xmin, a
 * failed fact or one past the batch limit is visible in the live row but absent from
 * the batch, so a batch-only look-ahead leaks it. The fact id comes from a sequence
 * with `CACHE 1` (migration 0263), so ids grow in real time, statement by statement:
 * - two changes of the SAME row are serialised by its row lock, so the second one's
 *   fact is inserted after the first commits: for one row, fact id order IS commit
 *   order, and the first fact after F is the earliest change after F;
 * - F and a change P of another row (a credit and a price) do not conflict. If P
 *   committed before F's statement ran, `P.id < F.id`; if F's transaction committed
 *   before P's statement ran, `P.id > F.id`. Either way the id order matches the
 *   commit order. Only when the two transactions overlap AND P's statement ran first
 *   while P committed last does the id order differ from commit order; PostgreSQL
 *   records no commit order (no `track_commit_timestamp`), so no reader can tell, and
 *   placing P before F is still a valid serial order of two non-conflicting
 *   transactions.
 *
 * Callers read the live row FIRST and this SECOND (two statements, read committed): a
 * change committing between them is then either already in the live value and absent
 * here (and placed before F, as it would be had it committed earlier), or present
 * here with `old` equal to the live value. Reading in the other order could miss it in
 * both places. A requeued failed fact whose later changes were already translated and
 * deleted reads the value as of its requeue; that is the one case left inexact.
 *
 * @param input - `{ tx, table, rowId, afterFactId }`.
 * @returns The `old` side, or null.
 */
export async function readCapturedOldAfter(input: {
    readonly tx: DrizzleClient;
    readonly table: IntegrationCapturedTableName;
    readonly rowId: string;
    readonly afterFactId: number;
}): Promise<FactRow> {
    const [row] = await input.tx
        .select({ old: integrationFacts.old })
        .from(integrationFacts)
        .where(
            and(
                eq(integrationFacts.tableName, input.table),
                eq(integrationFacts.rowId, input.rowId),
                eq(integrationFacts.op, 'UPDATE'),
                gt(integrationFacts.id, input.afterFactId)
            )
        )
        .orderBy(asc(integrationFacts.id))
        .limit(1);
    return (row?.old as FactRow | undefined) ?? null;
}

/**
 * A numeric column of an `old` side, or the live value when the side lacks it.
 *
 * @param input - `{ old, column, live }`.
 * @returns The value as of the fact.
 */
export function numberAsOf(input: {
    readonly old: FactRow;
    readonly column: string;
    readonly live: number;
}): number {
    const value = input.old?.[input.column];
    return typeof value === 'number' && Number.isInteger(value) ? value : input.live;
}

/**
 * Reads the succession chain rows reachable from `subscriptionId` by following each
 * row's own links (`succeeds_id` back while a succession is open, `succeeded_by_id`
 * both ways once S18 closed it), always by primary key.
 *
 * It never searches by `succeeds_id` (who points at me?), so an OPEN successor of
 * the subscription is not found. That is deliberate: such a search also returns cut
 * successors (S31 keeps their `succeeds_id`), the live-term trap G-R1-E guards
 * against. Nothing is lost for the credit `sequence`: the root is reached through
 * the backward links, and an open successor's first charge is strictly after the
 * predecessor's authorization window (G-R1-B), so none of its periods starts at or
 * before a predecessor's credit and none could count in that credit's rank.
 *
 * @param input - `{ tx, subscriptionId }`.
 * @returns The chain rows found.
 */
export async function readChainRows(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
}): Promise<readonly IntegrationChainRow[]> {
    const known = new Map<string, IntegrationChainRow>();
    let frontier: string[] = [input.subscriptionId];
    for (let step = 0; frontier.length > 0 && step < MAX_CHAIN_STEPS; step += 1) {
        const rows = await input.tx
            .select({
                id: subscriptions.id,
                class: subscriptions.class,
                succeedsId: subscriptions.succeedsId,
                succeededById: subscriptions.succeededById
            })
            .from(subscriptions)
            .where(
                or(
                    inArray(subscriptions.id, frontier),
                    inArray(subscriptions.succeededById, frontier)
                )
            );
        const next = new Set<string>();
        for (const row of rows) {
            if (!known.has(row.id)) {
                known.set(row.id, row);
                next.add(row.id);
            }
            for (const linked of [row.succeedsId, row.succeededById]) {
                if (linked && !known.has(linked)) next.add(linked);
            }
        }
        // New rows (to find a closed predecessor pointing at them) and linked ids not read yet.
        frontier = [...next];
    }
    return [...known.values()];
}

/**
 * The provider payment a reconciliation mark names in its opening event, for a mark
 * with no `reconciliation_mark_payment` row.
 *
 * The one-time addon chargeback path (`markAddonPaymentChargeback`, HOS-2391) opens
 * `CONTRACARGO` on the instance WITHOUT hanging the payment: the charge id, payment id
 * and amount travel only in the `reconciliation.mark_opened` event, written in the
 * same transaction as the mark's INSERT (`openReconciliationMark`). That event is
 * append-only, so reading `payment.id` from the mark's first event is as stable as the
 * hung row it stands in for.
 *
 * @param input - `{ tx, markId }`.
 * @returns The payment id, or null when no event of the mark names one.
 */
export async function readMarkOpenedEventPaymentId(input: {
    readonly tx: DrizzleClient;
    readonly markId: string;
}): Promise<string | null> {
    const markRef = JSON.stringify([{ field: 'reconciliation_mark.id', new: input.markId }]);
    const events = await input.tx
        .select({ changes: domainEvent.changes })
        .from(domainEvent)
        .where(
            and(
                eq(domainEvent.eventType, 'reconciliation.mark_opened'),
                sql`${domainEvent.changes} @> ${markRef}::jsonb`
            )
        )
        .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
    for (const event of events) {
        const named = event.changes.find((change) => change.field === 'payment.id')?.new;
        if (typeof named === 'string' && named.length > 0) return named;
    }
    return null;
}
