import {
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    INTEGRATION_FACT_FAILURE_REASON_MAX_LENGTH,
    type IntegrationFactOp,
    inArray,
    integrationFacts,
    isNull,
    sql
} from '@repo/db';
import type { IntegrationCapturedTableName } from '@repo/schemas';
import {
    type InsertIntegrationEventsResult,
    type QuarantinedIntegrationEvent,
    tryAcquireIntegrationRelayLock,
    writeIntegrationEventRows
} from './insert-integration-events';
import { INTEGRATION_TRANSLATE_BATCH_SIZE } from './integration-relay.constants';
import { IntegrationEventDraftError } from './integration-relay.errors';
import type {
    IntegrationFact,
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';
import { registeredIntegrationTables } from './integration-translator-registry';

/** Input of {@link translateIntegrationFacts}. */
export interface TranslateIntegrationFactsInput<TRead> {
    /** Captured table → translator. Only these tables' facts are read. */
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    /** Builds the read port of one fact, bound to its savepoint. */
    readonly buildRead: IntegrationReadPortFactory<TRead>;
    /** Facts per run. Defaults to {@link INTEGRATION_TRANSLATE_BATCH_SIZE}. */
    readonly batchSize?: number;
    /** Run inside this transaction instead of opening one. */
    readonly tx?: DrizzleClient;
    /** Instant written as `quarantined_at` and `failed_at`. Defaults to the current time. */
    readonly now?: Date;
    /** Once aborted, no new fact is picked; the facts already done are committed. */
    readonly signal?: AbortSignal;
    /** Past this instant, no new fact is picked; the facts already done are committed. */
    readonly deadlineAt?: Date;
    /**
     * Restricts the run to the facts of these captured rows (`row_id`). For replaying
     * one entity, and for tests that share a database with other suites. The xmin
     * filter and the `(txid, id)` order still apply.
     */
    readonly rowIds?: readonly string[];
}

/** A fact whose translation failed: kept, marked failed, skipped by later runs. */
export interface FailedIntegrationFact {
    readonly factId: number;
    readonly tableName: string;
    /** The stored `failure_reason`: an error name or code, never row values. */
    readonly reason: string;
}

/** Result of {@link translateIntegrationFacts}. */
export interface TranslateIntegrationFactsResult extends InsertIntegrationEventsResult {
    /** `lock_held` when another run held the relay lock and this one did nothing. */
    readonly skippedReason: 'lock_held' | null;
    /** True when the signal or the deadline stopped the run before the batch ended. */
    readonly stoppedEarly: boolean;
    /** Facts read in this run (processed or not). */
    readonly facts: number;
    /** Facts translated and deleted. */
    readonly translated: number;
    /** Event drafts the translators produced for the translated facts. */
    readonly drafts: number;
    /** Facts whose translation failed, marked failed in this run. */
    readonly failed: readonly FailedIntegrationFact[];
    /** The tables the run reads facts of (the registry's tables). */
    readonly registeredTables: readonly IntegrationCapturedTableName[];
}

/**
 * Reads the next batch of readable facts, ordered by `(txid, id)` (D-1, spec 7.2).
 *
 * `(txid, id)` is transaction START order, not commit order. What makes it safe is
 * the filter `txid < pg_snapshot_xmin(pg_current_snapshot())`: every transaction at
 * or above the xmin may still be running, so nothing at or above it is read now; a
 * fact that becomes visible later has `txid >=` today's xmin and is read, and gets
 * its `seq`, after everything read today. Only the non-failed facts of registered
 * tables are read, so facts waiting for a translator or a requeue never take a slot
 * of the batch.
 */
async function readCommittedFacts(input: {
    readonly tx: DrizzleClient;
    readonly tables: readonly string[];
    readonly limit: number;
    readonly rowIds?: readonly string[];
}): Promise<readonly IntegrationFact[]> {
    const rows = await input.tx
        .select({
            id: integrationFacts.id,
            txid: sql<string>`${integrationFacts.txid}::text`,
            tableName: integrationFacts.tableName,
            op: integrationFacts.op,
            rowId: integrationFacts.rowId,
            old: integrationFacts.old,
            new: integrationFacts.new,
            capturedAt: integrationFacts.capturedAt
        })
        .from(integrationFacts)
        .where(
            and(
                sql`${integrationFacts.txid} < pg_snapshot_xmin(pg_current_snapshot())`,
                isNull(integrationFacts.failedAt),
                inArray(integrationFacts.tableName, [...input.tables]),
                input.rowIds ? inArray(integrationFacts.rowId, [...input.rowIds]) : undefined
            )
        )
        .orderBy(asc(integrationFacts.txid), asc(integrationFacts.id))
        .limit(input.limit);
    return rows.map((row) => ({ ...row, op: row.op as IntegrationFactOp }));
}

/**
 * The stored reason of a failed fact. Built from the error's class name and its
 * code (an SQLSTATE or an upper-case code), never from its message, which can carry
 * row values. A draft rejected by the storability check keeps its fixed reason.
 * Also the reason the backfill reports for a row it could not translate.
 *
 * @param cause - The caught error.
 * @returns The reason, at most `INTEGRATION_FACT_FAILURE_REASON_MAX_LENGTH` characters.
 */
export function integrationFactFailureReason(cause: unknown): string {
    if (cause instanceof IntegrationEventDraftError) {
        return `${cause.name}:${cause.reason}`.slice(0, INTEGRATION_FACT_FAILURE_REASON_MAX_LENGTH);
    }
    const name = cause instanceof Error ? cause.name : typeof cause;
    const code =
        typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
    const safeCode = typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : null;
    return (safeCode ? `${name}:${safeCode}` : name).slice(
        0,
        INTEGRATION_FACT_FAILURE_REASON_MAX_LENGTH
    );
}

/** Whether the run must stop picking new facts. */
function shouldStop(input: { readonly signal?: AbortSignal; readonly deadlineAt?: Date }): boolean {
    return (
        input.signal?.aborted === true ||
        (input.deadlineAt !== undefined && Date.now() >= input.deadlineAt.getTime())
    );
}

/**
 * The relay's translate step (HOS-2780 spec 7.1, 7.2, 7.4; D-1, D-2).
 *
 * In ONE transaction:
 * 1. tries the relay advisory lock (`pg_try_advisory_xact_lock`). When another run
 *    holds it, returns `skippedReason: 'lock_held'` and does nothing, so stacked
 *    runs never wait on each other holding pool connections;
 * 2. reads up to `batchSize` readable facts of the registered tables, ordered by
 *    `(txid, id)`. Facts of any other table are never read (by D-10 none should
 *    exist; a leftover would wait, never be deleted untranslated);
 * 3. for each fact, inside its own savepoint: translates it (with a read port bound
 *    to the savepoint), checks the drafts, and
 *    writes them (`seq = nextval`, still under the lock). Any error there, from the
 *    translator, the storability check or the database (a CHECK, 22P05, ...), rolls
 *    back only that savepoint: the fact is kept, marked `failed_at` /
 *    `failure_reason`, and skipped by later runs until requeued. The other facts go
 *    on (delivery is unordered by contract);
 * 4. stops picking facts once `signal` aborts or `deadlineAt` passes;
 * 5. deletes the facts it translated, and commits.
 *
 * Prices as of a fact (spec 7.4, R-6) are NOT read from the batch: a translator asks
 * its read port with the fact's id, which reads the first later fact of the priced
 * row from the whole fact table (see `readCapturedOldAfter` in
 * `translators/integration-billing-read-port.ts` for the ordering argument).
 *
 * @param input - The registry, the read port factory, and optional batch size,
 *   transaction, clock, signal and deadline.
 * @returns Counts of facts, drafts and events, the quarantined drafts and the failed facts.
 */
export async function translateIntegrationFacts<TRead>(
    input: TranslateIntegrationFactsInput<TRead>
): Promise<TranslateIntegrationFactsResult> {
    const limit = input.batchSize ?? INTEGRATION_TRANSLATE_BATCH_SIZE;
    const registeredTables = registeredIntegrationTables({ registry: input.registry });
    const empty: TranslateIntegrationFactsResult = {
        skippedReason: null,
        stoppedEarly: false,
        facts: 0,
        translated: 0,
        drafts: 0,
        failed: [],
        registeredTables,
        inserted: 0,
        skipped: 0,
        quarantined: []
    };
    if (registeredTables.length === 0 || input.rowIds?.length === 0) return empty;

    const run = async (tx: DrizzleClient): Promise<TranslateIntegrationFactsResult> => {
        const now = input.now ?? new Date();
        if (!(await tryAcquireIntegrationRelayLock({ tx }))) {
            return { ...empty, skippedReason: 'lock_held' };
        }
        const facts = await readCommittedFacts({
            tx,
            tables: registeredTables,
            limit,
            rowIds: input.rowIds
        });
        if (facts.length === 0) return empty;

        const translatedIds: number[] = [];
        const failed: FailedIntegrationFact[] = [];
        const quarantined: QuarantinedIntegrationEvent[] = [];
        let drafts = 0;
        let inserted = 0;
        let skipped = 0;
        let stoppedEarly = false;
        for (const fact of facts) {
            if (shouldStop(input)) {
                stoppedEarly = true;
                break;
            }
            const translate = input.registry[fact.tableName as IntegrationCapturedTableName];
            if (!translate) continue;
            try {
                const outcome = await tx.transaction(async (savepoint) => {
                    const produced = await translate({
                        fact,
                        read: input.buildRead({ tx: savepoint })
                    });
                    const written = await writeIntegrationEventRows({
                        tx: savepoint,
                        drafts: produced,
                        now
                    });
                    return { produced: produced.length, written };
                });
                drafts += outcome.produced;
                inserted += outcome.written.inserted;
                skipped += outcome.written.skipped;
                quarantined.push(...outcome.written.quarantined);
                translatedIds.push(fact.id);
            } catch (cause) {
                const reason = integrationFactFailureReason(cause);
                await tx
                    .update(integrationFacts)
                    .set({ failedAt: now, failureReason: reason })
                    .where(eq(integrationFacts.id, fact.id));
                failed.push({ factId: fact.id, tableName: fact.tableName, reason });
            }
        }

        if (translatedIds.length > 0) {
            await tx.delete(integrationFacts).where(inArray(integrationFacts.id, translatedIds));
        }
        return {
            skippedReason: null,
            stoppedEarly,
            facts: facts.length,
            translated: translatedIds.length,
            drafts,
            failed,
            registeredTables,
            inserted,
            skipped,
            quarantined
        };
    };

    return input.tx ? run(input.tx) : getDb().transaction(run);
}
