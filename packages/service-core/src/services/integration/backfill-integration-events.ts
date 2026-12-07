import { type DrizzleClient, getDb, inArray, integrationEvents } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { IntegrationEventType } from '@repo/schemas';
import {
    buildIntegrationBackfillFacts,
    type IntegrationBackfillFact,
    type IntegrationBackfillRestriction,
    type IntegrationBackfillTable,
    type IntegrationBackfillWindow
} from './backfill-integration-facts';
import {
    drainIntegrationFactsForBackfill,
    type IntegrationBackfillSource,
    integrationBackfillSourceKey,
    pendingIntegrationSources
} from './backfill-integration-pending';
import { readIntegrationBackfillInstants } from './backfill-integration-sources';
import {
    buildIntegrationStatusBridges,
    isIntegrationStatusBridgeSource
} from './backfill-integration-status-bridges';
import {
    compareIntegrationBackfillDrafts,
    type IntegrationBackfillDraft,
    type IntegrationBackfillFailedRow,
    translateIntegrationBackfillFacts
} from './backfill-integration-translate';
import {
    countIntegrationDraftsBeforeWindow,
    INTEGRATION_BACKFILL_CHUNK_PAUSE_MS,
    type IntegrationBackfillSleep,
    planIntegrationBackfillWindows,
    runIntegrationBackfillChunks,
    sleepIntegrationBackfill
} from './backfill-integration-windows';
import {
    acquireIntegrationRelayLock,
    integrationDraftQuarantineReason,
    writeIntegrationEventRows
} from './insert-integration-events';
import type {
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';

export {
    INTEGRATION_BACKFILL_KEY_SUFFIX,
    type IntegrationBackfillFailedRow
} from './backfill-integration-translate';

const logger = createLogger('integration-backfill');

/** Synthetic facts per chunk (one transaction, one hold of the relay lock) by default. */
export const INTEGRATION_BACKFILL_CHUNK_SIZE = 1000;

/** Natural keys per existence query. */
const KEY_QUERY_CHUNK = 1000;

/** Input of {@link runIntegrationBackfill}. */
export interface RunIntegrationBackfillInput<TRead> {
    /** The production translators: the backfill has no payload logic of its own. */
    readonly registry: IntegrationTranslatorRegistry<TRead>;
    readonly buildRead: IntegrationReadPortFactory<TRead>;
    /**
     * Translate and count, write nothing (and take no lock, drain nothing, check no
     * pending fact). Its counts are an UPPER BOUND of what a real run inserts: a real
     * run first drains the relay's pending facts and leaves out (defers) any row that
     * still has one, which a dry run counts as inserted.
     */
    readonly dryRun: boolean;
    /** Run every chunk inside this transaction instead of one transaction per chunk. */
    readonly tx?: DrizzleClient;
    /** Instant written as `quarantined_at`. Defaults to the current time. */
    readonly now?: Date;
    /** Per-table row restriction (replay of one entity, tests). */
    readonly restrictTo?: IntegrationBackfillRestriction;
    /** Synthetic facts per chunk. Defaults to {@link INTEGRATION_BACKFILL_CHUNK_SIZE}. */
    readonly chunkSize?: number;
    /**
     * Milliseconds to wait after a chunk commits, before the next one takes the relay
     * lock, so the relay and the fan-out (which only TRY the lock) get it in between.
     * Defaults to {@link INTEGRATION_BACKFILL_CHUNK_PAUSE_MS}. Not applied in a dry run
     * (no lock taken) nor inside `tx` (the lock is held until `tx` ends anyway).
     */
    readonly chunkPauseMs?: number;
    /** How to wait `chunkPauseMs`. Defaults to a timer; tests inject their own. */
    readonly sleep?: IntegrationBackfillSleep;
}

/** Inserted and skipped events of one type. */
export interface IntegrationBackfillTypeCount {
    readonly type: IntegrationEventType;
    readonly inserted: number;
    readonly skipped: number;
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
    /** Rows left to the live relay: they still had a fact pending or failed. Always 0 in a dry run. */
    readonly deferred: number;
    /** Chunks (transactions) the run took. */
    readonly chunks: number;
    readonly byType: readonly IntegrationBackfillTypeCount[];
    readonly failures: readonly IntegrationBackfillFailedRow[];
}

/** A subscription or listing whose status bridge is due once the run reaches `changedAt`. */
interface BridgeCandidate {
    readonly source: IntegrationBackfillSource;
    readonly changedAt: Date | null;
}

/** What a run carries from one chunk to the next. */
interface BackfillState {
    /** Natural keys already handled (written, skipped or counted). */
    readonly seen: Set<string>;
    /** Drafts dated after the chunk that translated them: written in a later chunk. */
    held: IntegrationBackfillDraft[];
    readonly bridgeCandidates: Map<string, BridgeCandidate>;
    readonly counts: Map<IntegrationEventType, { inserted: number; skipped: number }>;
    readonly deferred: Set<string>;
    readonly failures: IntegrationBackfillFailedRow[];
    facts: number;
    inserted: number;
    skipped: number;
    quarantined: number;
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

/** A restriction naming exactly these sources, for re-reading their rows. */
function restrictionOf(
    sources: readonly IntegrationBackfillSource[]
): IntegrationBackfillRestriction {
    const byTable: Partial<Record<IntegrationBackfillTable, string[]>> = {};
    for (const source of sources) {
        const table = source.tableName as IntegrationBackfillTable;
        byTable[table] = [...(byTable[table] ?? []), source.rowId];
    }
    return byTable;
}

/**
 * Takes the bridge candidates due before `until` out of the state. Those read in this
 * chunk come back as read; those from an earlier chunk are read again, so the bridge
 * compares the CURRENT row with the last emitted status.
 */
async function takeDueBridgeFacts(input: {
    readonly tx: DrizzleClient;
    readonly state: BackfillState;
    readonly until: number;
    readonly current: ReadonlyMap<string, IntegrationBackfillFact>;
}): Promise<{
    readonly current: readonly IntegrationBackfillFact[];
    readonly reread: readonly IntegrationBackfillFact[];
}> {
    const due: IntegrationBackfillSource[] = [];
    for (const [key, candidate] of input.state.bridgeCandidates) {
        if (candidate.changedAt !== null && candidate.changedAt.getTime() >= input.until) continue;
        input.state.bridgeCandidates.delete(key);
        due.push(candidate.source);
    }
    const current = due.flatMap((source) => {
        const fact = input.current.get(integrationBackfillSourceKey(source));
        return fact ? [fact] : [];
    });
    const older = due.filter((source) => !input.current.has(integrationBackfillSourceKey(source)));
    if (older.length === 0) return { current, reread: [] };
    const keys = new Set(older.map(integrationBackfillSourceKey));
    const facts = await buildIntegrationBackfillFacts({
        tx: input.tx,
        restrictTo: restrictionOf(older)
    });
    const reread = facts.filter(
        ({ fact }) =>
            isIntegrationStatusBridgeSource(fact) && keys.has(integrationBackfillSourceKey(fact))
    );
    return { current, reread };
}

/**
 * Logs, without blocking the run, the drafts about to be written before their window
 * (out of `occurred_at` order). Not a failure: after dating every source like its
 * translator, only rows whose own instants contradict each other reach it, and
 * refusing them would block the whole backfill for one inconsistent row. The event is
 * still written (late `seq`, true `occurredAt`), which is what the live relay would do.
 */
function warnDraftsBeforeWindow(input: {
    readonly drafts: readonly IntegrationBackfillDraft[];
    readonly from?: Date;
}): void {
    const early = countIntegrationDraftsBeforeWindow(input);
    if (early.size === 0) return;
    logger.warn(
        {
            windowFrom: input.from?.toISOString(),
            byType: Object.fromEntries(early),
            count: [...early.values()].reduce((sum, count) => sum + count, 0)
        },
        '[integration-backfill] drafts dated before their chunk window are written out of occurred_at order'
    );
}

/** Sorts, deduplicates, checks and (unless `dryRun`) writes the drafts due in a chunk. */
async function writeDue(input: {
    readonly tx: DrizzleClient;
    readonly state: BackfillState;
    readonly drafts: readonly IntegrationBackfillDraft[];
    readonly dryRun: boolean;
    readonly now: Date;
    /** The chunk window's start: a fresh draft dated before it is reported. */
    readonly from?: Date;
}): Promise<void> {
    const { state } = input;
    const unique: IntegrationBackfillDraft[] = [];
    for (const entry of [...input.drafts].sort(compareIntegrationBackfillDrafts)) {
        if (state.seen.has(entry.draft.naturalKey)) continue;
        state.seen.add(entry.draft.naturalKey);
        unique.push(entry);
    }
    const existing = await existingNaturalKeys({
        tx: input.tx,
        keys: unique.map((entry) => entry.draft.naturalKey)
    });
    const fresh = unique.filter((entry) => !existing.has(entry.draft.naturalKey));
    warnDraftsBeforeWindow({ drafts: fresh, from: input.from });
    for (const { draft } of unique) {
        const count = state.counts.get(draft.type) ?? { inserted: 0, skipped: 0 };
        if (existing.has(draft.naturalKey)) count.skipped += 1;
        else count.inserted += 1;
        state.counts.set(draft.type, count);
    }
    let inserted = fresh.length;
    let quarantined = fresh.filter(
        ({ draft }) => integrationDraftQuarantineReason({ draft, now: input.now }) !== null
    ).length;
    if (!input.dryRun && fresh.length > 0) {
        const written = await writeIntegrationEventRows({
            tx: input.tx,
            drafts: fresh.map((entry) => entry.draft),
            now: input.now
        });
        inserted = written.inserted;
        quarantined = written.quarantined.length;
    }
    state.inserted += inserted;
    state.skipped += unique.length - inserted;
    state.quarantined += quarantined;
}

/** Keeps the facts whose row has no pending fact; records the others as deferred. */
function withoutPending(input: {
    readonly state: BackfillState;
    readonly facts: readonly IntegrationBackfillFact[];
    readonly pending: ReadonlySet<string>;
}): IntegrationBackfillFact[] {
    return input.facts.filter(({ fact }) => {
        const key = integrationBackfillSourceKey(fact);
        if (input.pending.has(key)) input.state.deferred.add(key);
        return !input.pending.has(key);
    });
}

/** One chunk: lock, drain, read the window, leave pending rows to the relay, translate, write. */
async function runChunk<TRead>(input: {
    readonly run: RunIntegrationBackfillInput<TRead>;
    readonly tx: DrizzleClient;
    readonly window: IntegrationBackfillWindow;
    readonly state: BackfillState;
    readonly now: Date;
}): Promise<void> {
    const { run, tx, state } = input;
    if (!run.dryRun) {
        await acquireIntegrationRelayLock({ tx });
        await drainIntegrationFactsForBackfill({
            tx,
            registry: run.registry,
            buildRead: run.buildRead,
            now: input.now,
            ...(run.restrictTo
                ? { rowIds: Object.values(run.restrictTo).flatMap((ids) => ids ?? []) }
                : {})
        });
    }
    const until = input.window.until?.getTime() ?? Number.POSITIVE_INFINITY;
    const fresh = await buildIntegrationBackfillFacts({
        tx,
        restrictTo: run.restrictTo,
        window: input.window
    });
    const dueHeld = state.held.filter(({ draft }) => draft.occurredAt.getTime() < until);
    state.held = state.held.filter(({ draft }) => draft.occurredAt.getTime() >= until);

    // Read AFTER the rows (see backfill-integration-pending.ts). A dry run drains
    // nothing, so every row whose fact the relay has not translated yet would read as
    // pending and be counted deferred; it checks none instead, and its counts are an
    // upper bound of what a real run inserts (a real run defers what is still pending).
    const pending = run.dryRun
        ? new Set<string>()
        : await pendingIntegrationSources({
              tx,
              sources: [...fresh.map(({ fact }) => fact), ...dueHeld.map(({ source }) => source)]
          });
    const kept = withoutPending({ state, facts: fresh, pending });
    const current = new Map<string, IntegrationBackfillFact>();
    for (const entry of kept) {
        if (!isIntegrationStatusBridgeSource(entry.fact)) continue;
        const key = integrationBackfillSourceKey(entry.fact);
        current.set(key, entry);
        state.bridgeCandidates.set(key, { source: entry.fact, changedAt: entry.changedAt });
    }
    const due = await takeDueBridgeFacts({ tx, state, until, current });
    const rereadPending = run.dryRun
        ? new Set<string>()
        : await pendingIntegrationSources({ tx, sources: due.reread.map(({ fact }) => fact) });
    const reread = withoutPending({ state, facts: due.reread, pending: rereadPending });

    const first = await translateIntegrationBackfillFacts({ ...run, tx, facts: kept });
    const bridges = await buildIntegrationStatusBridges({ tx, facts: [...due.current, ...reread] });
    const second = await translateIntegrationBackfillFacts({ ...run, tx, facts: bridges });
    state.facts += first.translated + second.translated;
    state.failures.push(...first.failures, ...second.failures);

    const held = dueHeld.filter(({ source }) => {
        const key = integrationBackfillSourceKey(source);
        if (pending.has(key)) state.deferred.add(key);
        return !pending.has(key);
    });
    const drafts = [...first.drafts, ...second.drafts, ...held];
    state.held.push(...drafts.filter(({ draft }) => draft.occurredAt.getTime() >= until));
    await writeDue({
        tx,
        state,
        drafts: drafts.filter(({ draft }) => draft.occurredAt.getTime() < until),
        dryRun: run.dryRun,
        now: input.now,
        ...(input.window.from ? { from: input.window.from } : {})
    });
}

/**
 * The historical backfill (HOS-2780 spec 7.11, AC-19; D-10, D-14, D-16).
 *
 * Plans windows of about `chunkSize` synthetic facts over their instants, ascending,
 * and runs each window as ONE chunk in its own transaction (all of them in `tx` when
 * given). Between two committed chunks of a real run it waits `chunkPauseMs` (500 ms
 * by default) with the lock released: the relay's translate step and the fan-out only
 * TRY the lock (`pg_try_advisory_xact_lock`) and skip their tick while a chunk holds
 * it, so without the gap back-to-back chunks would stall live push for the whole run.
 * A relay tick that starts during the gap takes the lock and the next chunk waits for
 * it; one that starts while a chunk runs skips that tick. An account closure waits for
 * the lock, so it runs at the latest after the chunk in progress. Inside `tx` the lock
 * is held until `tx` ends: nothing else gets it during the run. Each chunk:
 * 1. unless `dryRun`, takes the relay advisory lock, WAITING for it, and holds it until
 *    the chunk commits: every `seq` it assigns is above every committed one, so `seq`
 *    keeps growing across chunks;
 * 2. unless `dryRun`, drains the committed facts through the relay's translate step
 *    and, after reading its rows, leaves out every row that still has a fact pending
 *    or failed: those are emitted live, never first as historical
 *    (`backfill-integration-pending.ts`). A dry run does neither, so its counts are an
 *    upper bound of a real run's (`deferred` is 0, those rows count as inserted);
 * 3. translates the window's synthetic facts with the production translators, each in
 *    its own savepoint;
 * 4. adds the `…:backfill` status bridges due by the window's end
 *    (`buildIntegrationStatusBridges`): subscriptions and listings whose last emitted
 *    status is not their current one, compared under the lock after the drain;
 * 5. marks every draft `historical`, rewrites per-fact keys to `…:backfill`, keeps the
 *    drafts dated after the window for the chunk they fall in (a closure, a release),
 *    orders the rest by `occurred_at` (creations first at equal instants), drops
 *    repeated natural keys, and writes the ones that do not exist yet through
 *    `writeIntegrationEventRows` (`ON CONFLICT DO NOTHING`). Every source is dated
 *    like its translator dates its earliest event (`backfill-integration-facts.ts`),
 *    so no draft falls before its window; one that does anyway (a row whose own
 *    instants contradict each other) is logged as a warning and still written.
 *
 * Idempotent in either order with the live relay: both write the same natural key for
 * the same fact, and the UNIQUE index keeps the first. Backfill events are
 * `historical`, and the fan-out never creates a delivery for them (spec 7.6, AC-15).
 *
 * @param input - The translators, `dryRun`, and an optional transaction, clock,
 *   restriction, chunk size, pause between chunks and sleep.
 * @returns Counts per type, quarantined and deferred counts and the rows that could not be translated.
 */
export async function runIntegrationBackfill<TRead>(
    input: RunIntegrationBackfillInput<TRead>
): Promise<IntegrationBackfillResult> {
    const now = input.now ?? new Date();
    const chunkSize = Math.max(1, input.chunkSize ?? INTEGRATION_BACKFILL_CHUNK_SIZE);
    const instants = await readIntegrationBackfillInstants({
        tx: input.tx ?? getDb(),
        restrictTo: input.restrictTo
    });
    const windows = planIntegrationBackfillWindows({ instants, chunkSize });
    const state: BackfillState = {
        seen: new Set(),
        held: [],
        bridgeCandidates: new Map(),
        counts: new Map(),
        deferred: new Set(),
        failures: [],
        facts: 0,
        inserted: 0,
        skipped: 0,
        quarantined: 0
    };
    const pauses = !input.dryRun && !input.tx;
    await runIntegrationBackfillChunks({
        windows,
        pauseMs: pauses ? (input.chunkPauseMs ?? INTEGRATION_BACKFILL_CHUNK_PAUSE_MS) : 0,
        sleep: input.sleep ?? sleepIntegrationBackfill,
        runChunk: async (window) => {
            const chunk = (tx: DrizzleClient) => runChunk({ run: input, tx, window, state, now });
            if (input.tx) await chunk(input.tx);
            else await getDb().transaction(chunk);
        }
    });
    return {
        dryRun: input.dryRun,
        facts: state.facts,
        inserted: state.inserted,
        skipped: state.skipped,
        quarantined: state.quarantined,
        deferred: state.deferred.size,
        chunks: windows.length,
        byType: [...state.counts.entries()]
            .map(([type, count]) => ({ type, ...count }))
            .sort((left, right) => left.type.localeCompare(right.type)),
        failures: state.failures
    };
}
