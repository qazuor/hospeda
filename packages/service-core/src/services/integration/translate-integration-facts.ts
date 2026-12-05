import {
    asc,
    type DrizzleClient,
    getDb,
    type IntegrationFactOp,
    inArray,
    integrationFacts,
    sql
} from '@repo/db';
import type { IntegrationCapturedTableName } from '@repo/schemas';
import {
    acquireIntegrationRelayLock,
    type InsertIntegrationEventsResult,
    insertIntegrationEvents
} from './insert-integration-events';
import { INTEGRATION_TRANSLATE_BATCH_SIZE } from './integration-relay.constants';
import { IntegrationTranslationError } from './integration-relay.errors';
import type {
    IntegrationEventDraft,
    IntegrationFact,
    IntegrationTranslatorRegistry
} from './integration-translator.types';

/** Input of {@link translateIntegrationFacts}. */
export interface TranslateIntegrationFactsInput<TRead> {
    /** Captured table → translator. A table without one yields zero events. */
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    /** The read port handed to every translator. */
    readonly read: TRead;
    /** Facts per run. Defaults to {@link INTEGRATION_TRANSLATE_BATCH_SIZE}. */
    readonly batchSize?: number;
    /** Run inside this transaction instead of opening one. */
    readonly tx?: DrizzleClient;
    /** Instant written as `quarantined_at`. Defaults to the current time. */
    readonly now?: Date;
}

/** Result of {@link translateIntegrationFacts}. */
export interface TranslateIntegrationFactsResult extends InsertIntegrationEventsResult {
    /** Facts read, translated and deleted in this run. */
    readonly facts: number;
    /** Facts of a table without a translator: consumed with zero events. */
    readonly untranslated: number;
    /** Event drafts the translators produced. */
    readonly drafts: number;
}

/** Row shape read from `integration_fact`. */
interface FactRow {
    readonly id: number;
    readonly txid: string;
    readonly tableName: string;
    readonly op: IntegrationFactOp;
    readonly rowId: string;
    readonly old: Readonly<Record<string, unknown>> | null;
    readonly new: Readonly<Record<string, unknown>>;
    readonly capturedAt: Date;
}

/**
 * Reads the next batch of facts whose producing transaction has finished, in
 * commit-safe order (D-1, spec 7.2): `txid < pg_snapshot_xmin(pg_current_snapshot())`
 * means every transaction at or above the xmin may still be running, so nothing at
 * or above it is read now; a fact that becomes visible later has `txid >=` today's
 * xmin and is read by a later run, after everything read today.
 */
async function readCommittedFacts(input: {
    readonly tx: DrizzleClient;
    readonly limit: number;
}): Promise<readonly FactRow[]> {
    return input.tx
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
        .where(sql`${integrationFacts.txid} < pg_snapshot_xmin(pg_current_snapshot())`)
        .orderBy(asc(integrationFacts.txid), asc(integrationFacts.id))
        .limit(input.limit);
}

/** Whether a table name is one the registry type can key. */
function translatorFor<TRead>(input: {
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    readonly tableName: string;
}) {
    return Object.hasOwn(input.registry, input.tableName)
        ? input.registry[input.tableName as IntegrationCapturedTableName]
        : undefined;
}

/**
 * The relay's translate step (HOS-2780 spec 7.1, 7.2, 7.4; D-1, D-2).
 *
 * In ONE transaction, under the relay advisory lock:
 * 1. reads up to `batchSize` committed facts ordered by `(txid, id)`;
 * 2. hands each to its table's translator with the later facts of the batch;
 * 3. writes the drafts through {@link insertIntegrationEvents} (`seq = nextval`,
 *    Zod validation, quarantine, natural-key idempotency);
 * 4. deletes the facts it read, translated or not.
 *
 * Holding the lock until commit makes `seq` grow in commit order across relay runs
 * and the backfill. A translator that throws rolls the whole run back: no event is
 * written and the facts stay for the next run.
 *
 * @param input - The registry, the read port, and optional batch size, transaction and clock.
 * @returns Counts of facts, drafts, inserted / skipped events and the quarantined drafts.
 * @throws IntegrationTranslationError when a translator throws.
 * @throws IntegrationEventDraftError when a draft cannot be stored at all.
 */
export async function translateIntegrationFacts<TRead>(
    input: TranslateIntegrationFactsInput<TRead>
): Promise<TranslateIntegrationFactsResult> {
    const limit = input.batchSize ?? INTEGRATION_TRANSLATE_BATCH_SIZE;

    const run = async (tx: DrizzleClient): Promise<TranslateIntegrationFactsResult> => {
        await acquireIntegrationRelayLock({ tx });
        const facts: readonly IntegrationFact[] = await readCommittedFacts({ tx, limit });
        if (facts.length === 0) {
            return {
                facts: 0,
                untranslated: 0,
                drafts: 0,
                inserted: 0,
                skipped: 0,
                quarantined: []
            };
        }

        const drafts: IntegrationEventDraft[] = [];
        let untranslated = 0;
        for (const [index, fact] of facts.entries()) {
            const translate = translatorFor({
                registry: input.registry,
                tableName: fact.tableName
            });
            if (!translate) {
                untranslated += 1;
                continue;
            }
            try {
                drafts.push(
                    ...(await translate({
                        fact,
                        laterFacts: facts.slice(index + 1),
                        read: input.read
                    }))
                );
            } catch (cause) {
                throw new IntegrationTranslationError({
                    factId: fact.id,
                    tableName: fact.tableName,
                    cause
                });
            }
        }

        const written = await insertIntegrationEvents({ tx, drafts, now: input.now });
        await tx.delete(integrationFacts).where(
            inArray(
                integrationFacts.id,
                facts.map((fact) => fact.id)
            )
        );
        return { facts: facts.length, untranslated, drafts: drafts.length, ...written };
    };

    return input.tx ? run(input.tx) : getDb().transaction(run);
}
