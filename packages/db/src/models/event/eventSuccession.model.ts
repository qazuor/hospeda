import { asc, inArray } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { events } from '../../schemas/event/event.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { logError } from '../../utils/logger.ts';

/** The columns of an edition the succession logic reads (HOS-3086). */
export interface EventEditionRow {
    readonly id: string;
    readonly slug: string;
    readonly succeededByEventId: string | null;
    readonly moderationState: string;
    readonly visibility: string;
    readonly lifecycleState: string;
    readonly deletedAt: Date | null;
}

/** An edition that names one of the given editions as its successor. */
export interface EventPredecessorRow {
    readonly id: string;
    readonly slug: string;
    readonly deletedAt: Date | null;
}

/** Input shared by the three queries: ids plus the caller's transaction. */
interface EditionIdsInput {
    readonly ids: readonly string[];
    readonly tx?: DrizzleClient;
}

/**
 * Queries of the edition-succession chain (HOS-3086) over
 * `events.succeeded_by_event_id`.
 *
 * Deliberately NOT soft-delete filtered: the public resolver walks THROUGH a
 * soft-deleted edition, so every reader of the chain (validation, resolution,
 * predecessor lookup) must see the same graph. Callers decide what a deleted
 * row may be used for.
 */
export class EventSuccessionModel {
    private readonly entityName = 'event_succession';

    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    private async run<T>(
        method: string,
        ids: readonly string[],
        query: () => Promise<T>
    ): Promise<T> {
        try {
            return await query();
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, method, { ids }, err);
            } catch {}
            throw new DbError(this.entityName, method, { ids }, err.message, err);
        }
    }

    /**
     * Loads the given editions, soft-deleted ones included.
     *
     * @param input.ids - Edition ids.
     * @param input.tx - Optional transaction.
     * @returns The rows found, in no particular order.
     */
    async findEditions({ ids, tx }: EditionIdsInput): Promise<readonly EventEditionRow[]> {
        if (ids.length === 0) return [];
        return this.run('findEditions', ids, () =>
            this.client(tx)
                .select({
                    id: events.id,
                    slug: events.slug,
                    succeededByEventId: events.succeededByEventId,
                    moderationState: events.moderationState,
                    visibility: events.visibility,
                    lifecycleState: events.lifecycleState,
                    deletedAt: events.deletedAt
                })
                .from(events)
                .where(inArray(events.id, [...ids]))
        );
    }

    /**
     * Loads the editions whose successor is one of `ids`, soft-deleted ones
     * included (the resolver walks through them, so must the reverse lookup).
     *
     * @param input.ids - Successor ids.
     * @param input.tx - Optional transaction.
     * @returns The predecessor rows.
     */
    async findPredecessors({ ids, tx }: EditionIdsInput): Promise<readonly EventPredecessorRow[]> {
        if (ids.length === 0) return [];
        return this.run('findPredecessors', ids, () =>
            this.client(tx)
                .select({ id: events.id, slug: events.slug, deletedAt: events.deletedAt })
                .from(events)
                .where(inArray(events.succeededByEventId, [...ids]))
        );
    }

    /**
     * Locks the given edition rows (`SELECT ... FOR UPDATE`) in ascending id
     * order, so two writers locking overlapping chains always queue in the same
     * order instead of deadlocking. The locks live until `tx` ends.
     *
     * @param input.ids - Edition ids to lock.
     * @param input.tx - The write's transaction (required: a lock outside one
     *   would be released immediately).
     * @returns The ids that exist and are now locked.
     */
    async lockEditions({
        ids,
        tx
    }: {
        readonly ids: readonly string[];
        readonly tx: DrizzleClient;
    }): Promise<readonly string[]> {
        if (ids.length === 0) return [];
        const rows = await this.run('lockEditions', ids, () =>
            tx
                .select({ id: events.id })
                .from(events)
                .where(inArray(events.id, [...ids]))
                .orderBy(asc(events.id))
                .for('update')
        );
        return rows.map((row) => row.id);
    }
}
