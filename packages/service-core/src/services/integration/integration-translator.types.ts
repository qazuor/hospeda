import type { DrizzleClient, IntegrationFactOp } from '@repo/db';
import type {
    IntegrationCapturedTableName,
    IntegrationEventData,
    IntegrationEventSubject,
    IntegrationEventType
} from '@repo/schemas';

/** One captured row change, as the translate step hands it to a translator (spec 7.3). */
export interface IntegrationFact {
    readonly id: number;
    /** Producing transaction id (`xid8`, decimal text). Part of several natural keys (spec 8.2). */
    readonly txid: string;
    readonly tableName: string;
    readonly op: IntegrationFactOp;
    /** The captured row's `id`. */
    readonly rowId: string;
    /** Key and watched columns before the change; null on INSERT. */
    readonly old: Readonly<Record<string, unknown>> | null;
    /** Key and watched columns after the change. */
    readonly new: Readonly<Record<string, unknown>>;
    readonly capturedAt: Date;
}

/**
 * An event a translator wants written. `id`, `seq` and `emittedAt` are assigned at
 * insert (D-1); the `data` type follows the event `type`.
 */
export type IntegrationEventDraft = {
    readonly [K in IntegrationEventType]: {
        readonly type: K;
        readonly occurredAt: Date;
        readonly subject: IntegrationEventSubject;
        readonly naturalKey: string;
        readonly data: IntegrationEventData<K>;
        /** Backfill events are historical and never pushed. Defaults to false. */
        readonly historical?: boolean;
    };
}[IntegrationEventType];

/** Input of one {@link IntegrationTranslator} call. */
export interface IntegrationTranslateInput<TRead> {
    readonly fact: IntegrationFact;
    /**
     * The narrow read port of the translators (plan catalog, chain lookup, ...).
     *
     * There is no batch look-ahead input. A translator that needs a mutable value
     * (a billing option amount, an addon price) as of its fact asks the read port
     * with the fact's id, and the port reads the first later fact of that row from
     * the whole `integration_fact` table, not from the batch: the batch is in
     * `(txid, id)` order (transaction start, not commit) and holds only the facts
     * below the xmin, so a change visible in the live row can be missing from it.
     * The ordering argument is on `readCapturedOldAfter`
     * (`translators/integration-billing-read-port.ts`).
     */
    readonly read: TRead;
}

/**
 * Turns one fact of one table into zero or more event drafts (spec 7.4). Pure given
 * `read`, so every case is a unit test with a fake read port.
 */
export type IntegrationTranslator<TRead> = (
    input: IntegrationTranslateInput<TRead>
) => Promise<readonly IntegrationEventDraft[]>;

/**
 * Captured table → its translator. The translate step reads only the facts of the
 * tables registered here, which are exactly the tables carrying the capture trigger
 * (`INTEGRATION_ACTIVE_CAPTURE_TABLES`, D-10).
 */
export type IntegrationTranslatorRegistry<TRead> = Readonly<
    Partial<Record<IntegrationCapturedTableName, IntegrationTranslator<TRead>>>
>;

/**
 * Builds the read port for one fact, bound to that fact's savepoint: a failed read
 * rolls back only its own fact.
 */
export type IntegrationReadPortFactory<TRead> = (input: { readonly tx: DrizzleClient }) => TRead;
