import { type DrizzleClient, getDb, integrationEvents, sql } from '@repo/db';
import {
    INTEGRATION_EVENT_MAX_ENVELOPE_BYTES,
    INTEGRATION_EVENT_VERSION,
    IntegrationEventSchema,
    IntegrationEventTypeSchema
} from '@repo/schemas';
import {
    INTEGRATION_EVENT_INSERT_CHUNK_SIZE,
    INTEGRATION_RELAY_LOCK_KEY
} from './integration-relay.constants';
import { IntegrationEventDraftError } from './integration-relay.errors';
import type { IntegrationEventDraft } from './integration-translator.types';

/** A draft stored with `quarantined_at` set: never delivered, visible in admin. */
export interface QuarantinedIntegrationEvent {
    readonly naturalKey: string;
    readonly type: IntegrationEventDraft['type'];
    /**
     * Why it was quarantined, as stored in `quarantine_reason`: the Zod issue paths
     * and codes (`data.email:invalid_format`), or `oversized`. Never values.
     */
    readonly reason: string;
}

/** Result of {@link insertIntegrationEvents}. */
export interface InsertIntegrationEventsResult {
    /** Rows written, quarantined ones included. */
    readonly inserted: number;
    /** Drafts whose `natural_key` already existed (idempotent replay or backfill overlap). */
    readonly skipped: number;
    /** The written drafts that were quarantined. */
    readonly quarantined: readonly QuarantinedIntegrationEvent[];
}

/** Input of {@link insertIntegrationEvents}. */
export interface InsertIntegrationEventsInput {
    readonly drafts: readonly IntegrationEventDraft[];
    /**
     * The transaction to write in. Without one the helper opens its own. Either way
     * the relay lock is taken inside that transaction and held until it commits.
     */
    readonly tx?: DrizzleClient;
    /** Instant written as `quarantined_at`. Defaults to the current time. */
    readonly now?: Date;
}

/** `quarantine_reason` of an envelope over {@link INTEGRATION_EVENT_MAX_ENVELOPE_BYTES}. */
export const INTEGRATION_EVENT_OVERSIZED_REASON = 'oversized';

/** Longest `quarantine_reason` written. */
const QUARANTINE_REASON_MAX_LENGTH = 1000;

/** Placeholder envelope values for validation: the real ones exist only after insert. */
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000';

/**
 * Takes the relay advisory lock for the current transaction, waiting for it (D-1).
 * Re-entrant: a caller that already holds it takes it again at no cost. For writers
 * that must not skip (the backfill); the relay uses
 * {@link tryAcquireIntegrationRelayLock}.
 *
 * @param input - `{ tx }`, the transaction to lock in.
 */
export async function acquireIntegrationRelayLock(input: {
    readonly tx: DrizzleClient;
}): Promise<void> {
    await input.tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${INTEGRATION_RELAY_LOCK_KEY}, 0))`
    );
}

/**
 * Tries the relay advisory lock for the current transaction without waiting. A run
 * that does not get it is skipped: another run holds it and will translate.
 *
 * @param input - `{ tx }`, the transaction to lock in.
 * @returns Whether the lock is now held by this transaction.
 */
export async function tryAcquireIntegrationRelayLock(input: {
    readonly tx: DrizzleClient;
}): Promise<boolean> {
    const result = await input.tx.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${INTEGRATION_RELAY_LOCK_KEY}, 0)) AS locked`
    );
    return result.rows[0]?.locked === true;
}

/**
 * Validates one draft as the envelope it will become. A schema failure or an
 * envelope over 256 KiB returns the reason it must be quarantined. The backfill's dry
 * run uses it to count what a real run would quarantine.
 *
 * @param input - `{ draft, now }`: the draft and its `emittedAt` stand-in.
 * @returns The quarantine reason (Zod paths and codes, or `oversized`), or null when valid.
 */
export function integrationDraftQuarantineReason(input: {
    readonly draft: IntegrationEventDraft;
    readonly now: Date;
}): string | null {
    const { draft } = input;
    const envelope = {
        id: PLACEHOLDER_ID,
        // The largest seq the column can hold, so the size check never under-counts.
        seq: Number.MAX_SAFE_INTEGER,
        type: draft.type,
        version: INTEGRATION_EVENT_VERSION,
        occurredAt: draft.occurredAt.toISOString(),
        emittedAt: input.now.toISOString(),
        historical: draft.historical ?? false,
        naturalKey: draft.naturalKey,
        subject: draft.subject,
        data: draft.data
    };
    const parsed = IntegrationEventSchema.safeParse(envelope);
    if (!parsed.success) {
        // Paths and codes only: a Zod message can quote the offending value.
        return [
            ...new Set(
                parsed.error.issues.map(
                    (issue) => `${issue.path.map(String).join('.') || '(root)'}:${issue.code}`
                )
            )
        ]
            .join('; ')
            .slice(0, QUARANTINE_REASON_MAX_LENGTH);
    }
    const bytes = Buffer.byteLength(JSON.stringify(envelope), 'utf8');
    if (bytes > INTEGRATION_EVENT_MAX_ENVELOPE_BYTES) return INTEGRATION_EVENT_OVERSIZED_REASON;
    return null;
}

/**
 * Rejects a draft that cannot be stored even as quarantined: a type outside the
 * catalog, an invalid `occurredAt`, an empty natural key, or a `data` that is not a
 * JSON object (the `integration_event_data_object_check` CHECK). The translate step runs
 * it inside each fact's savepoint, so such a draft fails only its own fact.
 *
 * @param draft - The draft to check.
 * @throws IntegrationEventDraftError when the draft cannot be stored.
 */
export function assertIntegrationEventDraftStorable(draft: IntegrationEventDraft): void {
    if (!IntegrationEventTypeSchema.safeParse(draft.type).success) {
        throw new IntegrationEventDraftError({
            naturalKey: String(draft.naturalKey),
            reason: 'type is outside INTEGRATION_EVENT_TYPES'
        });
    }
    if (!(draft.occurredAt instanceof Date) || Number.isNaN(draft.occurredAt.getTime())) {
        throw new IntegrationEventDraftError({
            naturalKey: String(draft.naturalKey),
            reason: 'occurredAt is not a valid instant'
        });
    }
    if (typeof draft.naturalKey !== 'string' || draft.naturalKey.length === 0) {
        throw new IntegrationEventDraftError({
            naturalKey: String(draft.naturalKey),
            reason: 'naturalKey is empty'
        });
    }
    const data: unknown = draft.data;
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        throw new IntegrationEventDraftError({
            naturalKey: draft.naturalKey,
            reason: 'data is not a JSON object'
        });
    }
}

/** A subject column value that the uuid / varchar(16) columns can hold, or null. */
function storableSubject(draft: IntegrationEventDraft): {
    readonly subjectUserId: string | null;
    readonly subjectVertical: string | null;
} {
    const userId = draft.subject?.userId ?? null;
    const vertical = draft.subject?.vertical ?? null;
    return {
        subjectUserId:
            typeof userId === 'string' &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)
                ? userId
                : null,
        subjectVertical: typeof vertical === 'string' && vertical.length <= 16 ? vertical : null
    };
}

/** Input of {@link writeIntegrationEventRows}. */
export interface WriteIntegrationEventRowsInput {
    /** A transaction that ALREADY holds the relay advisory lock. */
    readonly tx: DrizzleClient;
    readonly drafts: readonly IntegrationEventDraft[];
    /** Instant written as `quarantined_at`. */
    readonly now: Date;
}

/**
 * Writes drafts as `integration_event` rows, for a caller that already holds the
 * relay advisory lock in `tx` (the translate step takes it once per run, then calls
 * this inside each fact's savepoint). Everyone else calls
 * {@link insertIntegrationEvents}, which takes the lock itself.
 *
 * Drafts sharing a `natural_key` are deduplicated (first one wins) before the rows
 * are built, so a quarantined entry is reported only for the row actually written.
 *
 * @param input - The locked transaction, the drafts and the quarantine instant.
 * @returns How many rows were written, how many were skipped, and the quarantined drafts.
 * @throws IntegrationEventDraftError when a draft cannot be stored at all.
 */
export async function writeIntegrationEventRows(
    input: WriteIntegrationEventRowsInput
): Promise<InsertIntegrationEventsResult> {
    for (const draft of input.drafts) assertIntegrationEventDraftStorable(draft);
    const firstByKey = new Map<string, IntegrationEventDraft>();
    for (const draft of input.drafts) {
        if (!firstByKey.has(draft.naturalKey)) firstByKey.set(draft.naturalKey, draft);
    }
    const drafts = [...firstByKey.values()];
    if (drafts.length === 0) return { inserted: 0, skipped: 0, quarantined: [] };

    const quarantined = new Map<string, QuarantinedIntegrationEvent>();
    const rows = drafts.map((draft) => {
        const reason = integrationDraftQuarantineReason({ draft, now: input.now });
        if (reason !== null) {
            quarantined.set(draft.naturalKey, {
                naturalKey: draft.naturalKey,
                type: draft.type,
                reason
            });
        }
        return {
            seq: sql<number>`nextval('integration_event_seq')`,
            type: draft.type,
            version: INTEGRATION_EVENT_VERSION,
            occurredAt: draft.occurredAt,
            ...storableSubject(draft),
            naturalKey: draft.naturalKey,
            data: draft.data as Readonly<Record<string, unknown>>,
            historical: draft.historical ?? false,
            quarantinedAt: reason === null ? null : input.now,
            quarantineReason: reason
        };
    });

    const writtenKeys = new Set<string>();
    for (let start = 0; start < rows.length; start += INTEGRATION_EVENT_INSERT_CHUNK_SIZE) {
        const written = await input.tx
            .insert(integrationEvents)
            .values(rows.slice(start, start + INTEGRATION_EVENT_INSERT_CHUNK_SIZE))
            .onConflictDoNothing({ target: integrationEvents.naturalKey })
            .returning({ naturalKey: integrationEvents.naturalKey });
        for (const row of written) writtenKeys.add(row.naturalKey);
    }
    return {
        inserted: writtenKeys.size,
        skipped: input.drafts.length - writtenKeys.size,
        quarantined: [...quarantined.values()].filter((entry) => writtenKeys.has(entry.naturalKey))
    };
}

/**
 * THE writer of `integration_event` (HOS-2780 spec 7.1, 7.4, 7.11; AC-20).
 *
 * Under the relay advisory lock, held until the surrounding transaction commits,
 * inserts each draft with `seq = nextval('integration_event_seq')`, in the order
 * given. Every draft is validated as the envelope it becomes (strict `data` schema,
 * subject rules, 256 KiB): an invalid or oversized draft is still stored, with
 * `quarantined_at` set, and is never delivered. A draft whose `natural_key` already
 * exists is skipped (`ON CONFLICT DO NOTHING`), which is what makes live translation
 * and backfill idempotent in either order.
 *
 * The relay's translate step and the backfill both write through this file;
 * `scripts/check-integration-outbox-writers.ts` fails CI on any other writer.
 *
 * @param input - The drafts, an optional transaction and the quarantine instant.
 * @returns How many rows were written, how many were skipped, and the quarantined drafts.
 * @throws IntegrationEventDraftError when a draft cannot be stored at all (type
 *   outside the catalog, invalid `occurredAt`, empty natural key, non-object data).
 */
export async function insertIntegrationEvents(
    input: InsertIntegrationEventsInput
): Promise<InsertIntegrationEventsResult> {
    for (const draft of input.drafts) assertIntegrationEventDraftStorable(draft);
    if (input.drafts.length === 0) return { inserted: 0, skipped: 0, quarantined: [] };
    const now = input.now ?? new Date();
    const run = async (tx: DrizzleClient): Promise<InsertIntegrationEventsResult> => {
        await acquireIntegrationRelayLock({ tx });
        return writeIntegrationEventRows({ tx, drafts: input.drafts, now });
    };
    return input.tx ? run(input.tx) : getDb().transaction(run);
}
