import { type DrizzleClient, getDb, inArray, integrationEvents } from '@repo/db';
import type { IntegrationEventType } from '@repo/schemas';
import {
    buildIntegrationBackfillFacts,
    type IntegrationBackfillFact,
    type IntegrationBackfillRestriction
} from './backfill-integration-facts';
import { buildIntegrationStatusBridges } from './backfill-integration-status-bridges';
import {
    acquireIntegrationRelayLock,
    assertIntegrationEventDraftStorable,
    integrationDraftQuarantineReason,
    writeIntegrationEventRows
} from './insert-integration-events';
import type {
    IntegrationEventDraft,
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';
import { integrationFactFailureReason } from './translate-integration-facts';

/** Suffix that replaces `:<txid>:<factId>` in a per-fact natural key (spec 8.2). */
export const INTEGRATION_BACKFILL_KEY_SUFFIX = 'backfill';

/** Natural keys per existence query. */
const KEY_QUERY_CHUNK = 1000;

/** Input of {@link runIntegrationBackfill}. */
export interface RunIntegrationBackfillInput<TRead> {
    /** The production translators: the backfill has no payload logic of its own. */
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    readonly buildRead: IntegrationReadPortFactory<TRead>;
    /** Translate and count, write nothing (and take no lock). */
    readonly dryRun: boolean;
    /** Run inside this transaction instead of opening one. */
    readonly tx?: DrizzleClient;
    /** Instant written as `quarantined_at`. Defaults to the current time. */
    readonly now?: Date;
    /** Per-table row restriction (replay of one entity, tests). */
    readonly restrictTo?: IntegrationBackfillRestriction;
}

/** Inserted and skipped events of one type. */
export interface IntegrationBackfillTypeCount {
    readonly type: IntegrationEventType;
    readonly inserted: number;
    readonly skipped: number;
}

/** A source row whose synthetic fact the translator refused. */
export interface IntegrationBackfillFailedRow {
    readonly table: string;
    readonly rowId: string;
    /** Error name and code, never row values (`integrationFactFailureReason`). */
    readonly reason: string;
}

/** Result of {@link runIntegrationBackfill}. */
export interface IntegrationBackfillResult {
    readonly dryRun: boolean;
    /** Synthetic facts translated, status bridges included. */
    readonly facts: number;
    /** Events written (dry run: that would be written). */
    readonly inserted: number;
    /** Events whose natural key already existed. */
    readonly skipped: number;
    /** Inserted events that are stored quarantined. */
    readonly quarantined: number;
    readonly byType: readonly IntegrationBackfillTypeCount[];
    readonly failures: readonly IntegrationBackfillFailedRow[];
}

/** Events created at one instant come out entity-first: a creation precedes its changes. */
const TYPE_RANK: Readonly<Partial<Record<IntegrationEventType, number>>> = {
    'user.created': 0,
    'listing.created': 1,
    'trial.started': 2,
    'subscription.created': 3
};

/** The order backfill events get their `seq` in: `occurred_at`, then creations first. */
function compareDrafts(left: IntegrationEventDraft, right: IntegrationEventDraft): number {
    const byTime = left.occurredAt.getTime() - right.occurredAt.getTime();
    if (byTime !== 0) return byTime;
    const byRank = (TYPE_RANK[left.type] ?? 9) - (TYPE_RANK[right.type] ?? 9);
    if (byRank !== 0) return byRank;
    return left.naturalKey < right.naturalKey ? -1 : left.naturalKey > right.naturalKey ? 1 : 0;
}

/**
 * Translates synthetic facts with the production translators, each in its own
 * savepoint (a failed read rolls back only its fact). A refused fact is reported, never
 * guessed; a table without a translator is skipped.
 */
async function translateSynthetic<TRead>(input: {
    readonly tx: DrizzleClient;
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    readonly buildRead: IntegrationReadPortFactory<TRead>;
    readonly facts: readonly IntegrationBackfillFact[];
}): Promise<{
    readonly drafts: IntegrationEventDraft[];
    readonly failures: IntegrationBackfillFailedRow[];
    readonly translated: number;
}> {
    const drafts: IntegrationEventDraft[] = [];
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
            // A per-fact key (`…:<txid>:<factId>`) names a captured transaction the
            // backfill does not have: it becomes `…:backfill` (spec 8.2).
            const perFact = `:${fact.txid}:${fact.id}`;
            for (const draft of produced) {
                drafts.push({
                    ...draft,
                    historical: true,
                    naturalKey: draft.naturalKey.endsWith(perFact)
                        ? `${draft.naturalKey.slice(0, -perFact.length)}:${INTEGRATION_BACKFILL_KEY_SUFFIX}`
                        : draft.naturalKey
                } as IntegrationEventDraft);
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

/** The natural keys among `keys` that already exist. */
async function existingNaturalKeys(input: {
    readonly tx: DrizzleClient;
    readonly keys: readonly string[];
}): Promise<ReadonlySet<string>> {
    const found = new Set<string>();
    for (let start = 0; start < input.keys.length; start += KEY_QUERY_CHUNK) {
        const chunk = input.keys.slice(start, start + KEY_QUERY_CHUNK);
        const rows = await input.tx
            .select({ naturalKey: integrationEvents.naturalKey })
            .from(integrationEvents)
            .where(inArray(integrationEvents.naturalKey, [...chunk]));
        for (const row of rows) found.add(row.naturalKey);
    }
    return found;
}

/**
 * The historical backfill (HOS-2780 spec 7.11, AC-19; D-10, D-14, D-16).
 *
 * In ONE transaction:
 * 1. unless `dryRun`, takes the relay advisory lock, WAITING for it
 *    (`pg_advisory_xact_lock`), and holds it until commit: no relay run writes events
 *    meanwhile, and every `seq` this run assigns is above every committed one;
 * 2. builds the synthetic facts (`buildIntegrationBackfillFacts`) and translates them
 *    with the production translators, each in its own savepoint;
 * 3. adds the `…:backfill` status bridges (`buildIntegrationStatusBridges`) for rows
 *    whose last emitted status is not their current one, and translates those too;
 * 4. marks every draft `historical`, rewrites per-fact keys to `…:backfill`, orders
 *    the drafts by `occurred_at` (creations first at equal instants) and drops repeated
 *    natural keys;
 * 5. reads which natural keys already exist (live translation or an earlier backfill
 *    wrote them) and, unless `dryRun`, writes the others through
 *    `writeIntegrationEventRows` (`ON CONFLICT DO NOTHING`), so `seq` grows in
 *    `occurred_at` order.
 *
 * Idempotent in either order with the live relay: both write the same natural key for
 * the same fact, and the UNIQUE index keeps the first. Backfill events are
 * `historical`, and the fan-out never creates a delivery for them (spec 7.6, AC-15).
 *
 * @param input - The translators, `dryRun`, and an optional transaction, clock and restriction.
 * @returns Counts per type, quarantined count and the rows that could not be translated.
 */
export async function runIntegrationBackfill<TRead>(
    input: RunIntegrationBackfillInput<TRead>
): Promise<IntegrationBackfillResult> {
    const now = input.now ?? new Date();
    const run = async (tx: DrizzleClient): Promise<IntegrationBackfillResult> => {
        if (!input.dryRun) await acquireIntegrationRelayLock({ tx });
        const synthetic = await buildIntegrationBackfillFacts({
            tx,
            restrictTo: input.restrictTo
        });
        const first = await translateSynthetic({ ...input, tx, facts: synthetic });
        const bridges = await buildIntegrationStatusBridges({
            tx,
            facts: synthetic,
            drafts: first.drafts
        });
        const second = await translateSynthetic({ ...input, tx, facts: bridges });

        const ordered = [...first.drafts, ...second.drafts].sort(compareDrafts);
        const unique: IntegrationEventDraft[] = [];
        const seen = new Set<string>();
        for (const draft of ordered) {
            if (seen.has(draft.naturalKey)) continue;
            seen.add(draft.naturalKey);
            unique.push(draft);
        }
        const existing = await existingNaturalKeys({ tx, keys: [...seen] });
        const fresh = unique.filter((draft) => !existing.has(draft.naturalKey));

        const counts = new Map<IntegrationEventType, { inserted: number; skipped: number }>();
        for (const draft of unique) {
            const entry = counts.get(draft.type) ?? { inserted: 0, skipped: 0 };
            if (existing.has(draft.naturalKey)) entry.skipped += 1;
            else entry.inserted += 1;
            counts.set(draft.type, entry);
        }
        const byType = [...counts.entries()]
            .map(([type, count]) => ({ type, ...count }))
            .sort((left, right) => left.type.localeCompare(right.type));

        let inserted = fresh.length;
        let quarantined = fresh.filter(
            (draft) => integrationDraftQuarantineReason({ draft, now }) !== null
        ).length;
        if (!input.dryRun && fresh.length > 0) {
            const written = await writeIntegrationEventRows({ tx, drafts: fresh, now });
            inserted = written.inserted;
            quarantined = written.quarantined.length;
        }
        return {
            dryRun: input.dryRun,
            facts: first.translated + second.translated,
            inserted,
            skipped: unique.length - inserted,
            quarantined,
            byType,
            failures: [...first.failures, ...second.failures]
        };
    };
    return input.tx ? run(input.tx) : getDb().transaction(run);
}
