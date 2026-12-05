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
    acquireIntegrationRelayLock,
    assertIntegrationEventDraftStorable,
    type InsertIntegrationEventsResult,
    insertIntegrationEvents
} from './insert-integration-events';
import { INTEGRATION_TRANSLATE_BATCH_SIZE } from './integration-relay.constants';
import { IntegrationEventDraftError } from './integration-relay.errors';
import type {
    IntegrationEventDraft,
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
}

/** A fact whose translator threw: kept, marked failed, skipped by later runs. */
export interface FailedIntegrationFact {
    readonly factId: number;
    readonly tableName: string;
    /** The stored `failure_reason`: an error name or code, never row values. */
    readonly reason: string;
}

/** Result of {@link translateIntegrationFacts}. */
export interface TranslateIntegrationFactsResult extends InsertIntegrationEventsResult {
    /** Facts read in this run (translated plus failed). */
    readonly facts: number;
    /** Facts translated and deleted. */
    readonly translated: number;
    /** Event drafts the translators produced. */
    readonly drafts: number;
    /** Facts whose translator threw, marked failed in this run. */
    readonly failed: readonly FailedIntegrationFact[];
    /** The tables the run reads facts of (the registry's tables). */
    readonly registeredTables: readonly IntegrationCapturedTableName[];
}

/**
 * Reads the next batch of readable facts in commit-safe order (D-1, spec 7.2).
 *
 * `txid < pg_snapshot_xmin(pg_current_snapshot())` means every transaction at or
 * above the xmin may still be running, so nothing at or above it is read now; a
 * fact that becomes visible later has `txid >=` today's xmin and is read by a later
 * run. Only the non-failed facts of registered tables are read, so facts waiting
 * for a translator or a requeue never take a slot of the batch.
 */
async function readCommittedFacts(input: {
    readonly tx: DrizzleClient;
    readonly tables: readonly string[];
    readonly limit: number;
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
                inArray(integrationFacts.tableName, [...input.tables])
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
 */
function failureReasonOf(cause: unknown): string {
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

/**
 * The relay's translate step (HOS-2780 spec 7.1, 7.2, 7.4; D-1, D-2).
 *
 * In ONE transaction, under the relay advisory lock:
 * 1. reads up to `batchSize` readable facts of the registered tables, ordered by
 *    `(txid, id)`. Facts of other tables are never read and wait in place, so the
 *    deploys between PR 1 and the PRs that register translators need no backfill;
 * 2. translates each fact inside its own savepoint, with the later facts of the
 *    batch and a read port bound to that savepoint. A translator that throws, or a
 *    draft that cannot be stored, rolls back only that savepoint: the fact is kept,
 *    marked `failed_at` / `failure_reason`, and skipped by later runs until
 *    requeued. The other facts go on (delivery is unordered by contract);
 * 3. writes the drafts through {@link insertIntegrationEvents} (`seq = nextval`,
 *    Zod validation, quarantine, natural-key idempotency);
 * 4. deletes the facts it translated.
 *
 * Holding the lock until commit makes `seq` grow in commit order across relay runs
 * and the backfill.
 *
 * @param input - The registry, the read port factory, and optional batch size, transaction and clock.
 * @returns Counts of facts, drafts and events, the quarantined drafts and the failed facts.
 */
export async function translateIntegrationFacts<TRead>(
    input: TranslateIntegrationFactsInput<TRead>
): Promise<TranslateIntegrationFactsResult> {
    const limit = input.batchSize ?? INTEGRATION_TRANSLATE_BATCH_SIZE;
    const registeredTables = registeredIntegrationTables({ registry: input.registry });
    const empty: TranslateIntegrationFactsResult = {
        facts: 0,
        translated: 0,
        drafts: 0,
        failed: [],
        registeredTables,
        inserted: 0,
        skipped: 0,
        quarantined: []
    };
    if (registeredTables.length === 0) return empty;

    const run = async (tx: DrizzleClient): Promise<TranslateIntegrationFactsResult> => {
        const now = input.now ?? new Date();
        await acquireIntegrationRelayLock({ tx });
        const facts = await readCommittedFacts({ tx, tables: registeredTables, limit });
        if (facts.length === 0) return empty;

        const drafts: IntegrationEventDraft[] = [];
        const translatedIds: number[] = [];
        const failed: FailedIntegrationFact[] = [];
        for (const [index, fact] of facts.entries()) {
            const translate = input.registry[fact.tableName as IntegrationCapturedTableName];
            if (!translate) continue;
            try {
                const factDrafts = await tx.transaction(async (savepoint) => {
                    const produced = await translate({
                        fact,
                        laterFacts: facts.slice(index + 1),
                        read: input.buildRead({ tx: savepoint })
                    });
                    for (const draft of produced) assertIntegrationEventDraftStorable(draft);
                    return produced;
                });
                drafts.push(...factDrafts);
                translatedIds.push(fact.id);
            } catch (cause) {
                const reason = failureReasonOf(cause);
                await tx
                    .update(integrationFacts)
                    .set({ failedAt: now, failureReason: reason })
                    .where(eq(integrationFacts.id, fact.id));
                failed.push({ factId: fact.id, tableName: fact.tableName, reason });
            }
        }

        const written = await insertIntegrationEvents({ tx, drafts, now });
        if (translatedIds.length > 0) {
            await tx.delete(integrationFacts).where(inArray(integrationFacts.id, translatedIds));
        }
        return {
            facts: facts.length,
            translated: translatedIds.length,
            drafts: drafts.length,
            failed,
            registeredTables,
            ...written
        };
    };

    return input.tx ? run(input.tx) : getDb().transaction(run);
}
