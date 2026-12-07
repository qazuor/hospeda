import { type DrizzleClient, inArray, integrationFacts } from '@repo/db';
import { INTEGRATION_TRANSLATE_BATCH_SIZE } from './integration-relay.constants';
import type {
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';
import { translateIntegrationFacts } from './translate-integration-facts';

/**
 * The live side of a backfill chunk (HOS-2780 spec 7.2, 7.11; AC-19).
 *
 * A row whose change is already captured (a fact committed but not translated yet, or a
 * failed one) must be emitted by the RELAY, with its live natural key and
 * `historical: false`. If the backfill wrote that row's event first, the relay's
 * insert would hit `ON CONFLICT DO NOTHING` and the live event would never be pushed;
 * a `…:backfill` status bridge would even repeat the same transition under a second
 * key. So each chunk, under the relay lock:
 * 1. drains the committed facts through the normal translate step
 *    ({@link drainIntegrationFactsForBackfill}), in the chunk's own transaction;
 * 2. reads its rows;
 * 3. leaves out every row that STILL has a fact ({@link pendingIntegrationSources}):
 *    a failed one, or one of a transaction committed after the snapshot the translate
 *    step reads below. They are emitted live once translated (or requeued).
 *
 * Step 3 runs AFTER step 2 on purpose. Each statement of the chunk sees what was
 * committed before it started, and a captured change commits together with its fact:
 * so any row version step 2 saw has its fact visible to step 3, unless that fact was
 * already translated and deleted, which only a relay holding the lock can do, and the
 * chunk holds it.
 */

/** Translate batches one drain runs at most; a backlog beyond that waits for the relay. */
export const INTEGRATION_BACKFILL_DRAIN_MAX_BATCHES = 10;

/** Row ids per pending-fact query. */
const SOURCE_QUERY_CHUNK = 1000;

/** One captured row a synthetic fact or a draft comes from. */
export interface IntegrationBackfillSource {
    readonly tableName: string;
    readonly rowId: string;
}

/** The key of a source in a set: `<table>:<rowId>`. */
export function integrationBackfillSourceKey(source: IntegrationBackfillSource): string {
    return `${source.tableName}:${source.rowId}`;
}

/**
 * Translates the committed facts with the relay's own translate step, inside `tx`,
 * which must ALREADY hold the relay advisory lock: the translate step tries the lock
 * again, and a transaction re-taking an advisory lock it holds always gets it.
 *
 * @param input - The locked transaction, the translators, the clock and an optional
 *   row restriction (tests, replay of one entity).
 * @returns How many events the drain inserted.
 */
export async function drainIntegrationFactsForBackfill<TRead>(input: {
    readonly tx: DrizzleClient;
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    readonly buildRead: IntegrationReadPortFactory<TRead>;
    readonly now: Date;
    readonly rowIds?: readonly string[];
}): Promise<{ readonly inserted: number }> {
    let inserted = 0;
    for (let batch = 0; batch < INTEGRATION_BACKFILL_DRAIN_MAX_BATCHES; batch += 1) {
        const run = await translateIntegrationFacts({
            registry: input.registry,
            buildRead: input.buildRead,
            tx: input.tx,
            now: input.now,
            ...(input.rowIds ? { rowIds: input.rowIds } : {})
        });
        if (run.skippedReason !== null) {
            throw new Error('the backfill chunk does not hold the relay lock');
        }
        inserted += run.inserted;
        // A short batch means nothing readable is left.
        if (run.facts < INTEGRATION_TRANSLATE_BATCH_SIZE) break;
    }
    return { inserted };
}

/**
 * The sources among `sources` that still have a fact in `integration_fact`, pending or
 * failed. Read after the chunk's rows (see the module header).
 *
 * @param input - The chunk's transaction and the sources to check.
 * @returns Their keys ({@link integrationBackfillSourceKey}).
 */
export async function pendingIntegrationSources(input: {
    readonly tx: DrizzleClient;
    readonly sources: readonly IntegrationBackfillSource[];
}): Promise<ReadonlySet<string>> {
    const wanted = new Set(input.sources.map(integrationBackfillSourceKey));
    const rowIds = [...new Set(input.sources.map((source) => source.rowId))];
    const found = new Set<string>();
    for (let start = 0; start < rowIds.length; start += SOURCE_QUERY_CHUNK) {
        const chunk = rowIds.slice(start, start + SOURCE_QUERY_CHUNK);
        const rows = await input.tx
            .selectDistinct({
                tableName: integrationFacts.tableName,
                rowId: integrationFacts.rowId
            })
            .from(integrationFacts)
            .where(inArray(integrationFacts.rowId, chunk));
        for (const row of rows) {
            const key = integrationBackfillSourceKey(row);
            if (wanted.has(key)) found.add(key);
        }
    }
    return found;
}
