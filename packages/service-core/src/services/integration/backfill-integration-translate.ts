import type { DrizzleClient } from '@repo/db';
import type { IntegrationEventType } from '@repo/schemas';
import type { IntegrationBackfillFact } from './backfill-integration-facts';
import type { IntegrationBackfillSource } from './backfill-integration-pending';
import { assertIntegrationEventDraftStorable } from './insert-integration-events';
import type {
    IntegrationEventDraft,
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';
import { integrationFactFailureReason } from './translate-integration-facts';

/** Suffix that replaces `:<txid>:<factId>` in a per-fact natural key (spec 8.2). */
export const INTEGRATION_BACKFILL_KEY_SUFFIX = 'backfill';

/** A source row whose synthetic fact the translator refused. */
export interface IntegrationBackfillFailedRow {
    readonly table: string;
    readonly rowId: string;
    /** Error name and code, never row values (`integrationFactFailureReason`). */
    readonly reason: string;
}

/** A backfill draft and the captured row it was translated from. */
export interface IntegrationBackfillDraft {
    readonly draft: IntegrationEventDraft;
    readonly source: IntegrationBackfillSource;
}

/** Events created at one instant come out entity-first: a creation precedes its changes. */
const TYPE_RANK: Readonly<Partial<Record<IntegrationEventType, number>>> = {
    'user.created': 0,
    'listing.created': 1,
    'trial.started': 2,
    'subscription.created': 3
};

/**
 * The order backfill events get their `seq` in: `occurred_at`, then creations first,
 * then natural key.
 *
 * @param left - One draft.
 * @param right - The other draft.
 * @returns Negative, zero or positive, as for `Array.prototype.sort`.
 */
export function compareIntegrationBackfillDrafts(
    left: IntegrationBackfillDraft,
    right: IntegrationBackfillDraft
): number {
    const byTime = left.draft.occurredAt.getTime() - right.draft.occurredAt.getTime();
    if (byTime !== 0) return byTime;
    const byRank = (TYPE_RANK[left.draft.type] ?? 9) - (TYPE_RANK[right.draft.type] ?? 9);
    if (byRank !== 0) return byRank;
    const leftKey = left.draft.naturalKey;
    const rightKey = right.draft.naturalKey;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

/**
 * Translates synthetic facts with the production translators, each in its own
 * savepoint (a failed read rolls back only its fact). A refused fact is reported, never
 * guessed; a table without a translator is skipped. Every draft comes out
 * `historical`, its per-fact key (`…:<txid>:<factId>`, which names a captured
 * transaction the backfill does not have) rewritten to `…:backfill` (spec 8.2).
 *
 * @param input - The chunk's transaction, the translators and the synthetic facts.
 * @returns The drafts with their source rows, the refused rows and how many facts were translated.
 */
export async function translateIntegrationBackfillFacts<TRead>(input: {
    readonly tx: DrizzleClient;
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    readonly buildRead: IntegrationReadPortFactory<TRead>;
    readonly facts: readonly IntegrationBackfillFact[];
}): Promise<{
    readonly drafts: readonly IntegrationBackfillDraft[];
    readonly failures: readonly IntegrationBackfillFailedRow[];
    readonly translated: number;
}> {
    const drafts: IntegrationBackfillDraft[] = [];
    const failures: IntegrationBackfillFailedRow[] = [];
    let translated = 0;
    for (const { fact } of input.facts) {
        const translate = input.registry[fact.tableName as keyof typeof input.registry];
        if (!translate) continue;
        translated += 1;
        try {
            const produced = await input.tx.transaction(async (savepoint) => {
                const out = await translate({ fact, read: input.buildRead({ tx: savepoint }) });
                for (const draft of out) assertIntegrationEventDraftStorable(draft);
                return out;
            });
            const perFact = `:${fact.txid}:${fact.id}`;
            const source = { tableName: fact.tableName, rowId: fact.rowId };
            for (const draft of produced) {
                drafts.push({
                    source,
                    draft: {
                        ...draft,
                        historical: true,
                        naturalKey: draft.naturalKey.endsWith(perFact)
                            ? `${draft.naturalKey.slice(0, -perFact.length)}:${INTEGRATION_BACKFILL_KEY_SUFFIX}`
                            : draft.naturalKey
                    } as IntegrationEventDraft
                });
            }
        } catch (cause) {
            failures.push({
                table: fact.tableName,
                rowId: fact.rowId,
                reason: integrationFactFailureReason(cause)
            });
        }
    }
    return { drafts, failures, translated };
}
