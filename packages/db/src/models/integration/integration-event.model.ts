/**
 * @file integration-event.model.ts
 *
 * Read-only model for the append-only `integration_event` table (HOS-2780 spec 8.1).
 *
 * **No write methods on purpose:** the only writer is `insertIntegrationEvents`
 * (`@repo/service-core`, `services/integration/`), which takes the relay advisory
 * lock and assigns `seq` from `integration_event_seq` (D-1). A second writer here
 * would bypass the ordering guarantee; `scripts/check-integration-outbox-writers.ts`
 * rejects one (AC-20).
 */

import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    integrationEvents,
    type SelectIntegrationEvent
} from '../../schemas/integration/integration-event.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationEvent';

/** Input of {@link IntegrationEventModel.findByNaturalKey}. */
export interface FindIntegrationEventByNaturalKeyInput {
    readonly naturalKey: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationEventModel.listFeedPage}. */
export interface ListIntegrationFeedPageInput {
    /** The client's subscribed types; an empty list reads nothing. */
    readonly eventTypes: readonly string[];
    /** Only events with a larger `seq` are read. */
    readonly afterSeq: number;
    /** Rows to read at most. */
    readonly limit: number;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationEventModel.readMaxSeq}. */
export interface ReadIntegrationEventMaxSeqInput {
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationEventModel.findWindowEndSeq}. */
export interface FindIntegrationEventWindowEndSeqInput {
    /** The window starts strictly above this `seq`. */
    readonly afterSeq: number;
    /** Events the window holds at most. */
    readonly size: number;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationEventModel.findByIds}. */
export interface FindIntegrationEventsByIdsInput {
    readonly ids: readonly string[];
    readonly tx?: DrizzleClient;
}

/** Read-only model for `integration_event`. */
export class IntegrationEventModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Finds the event with one natural key (the idempotency key shared by live
     * translation and backfill).
     *
     * @param input - The natural key and an optional transaction.
     * @returns The event, or null.
     * @throws DbError if the query fails.
     */
    async findByNaturalKey(
        input: FindIntegrationEventByNaturalKeyInput
    ): Promise<SelectIntegrationEvent | null> {
        try {
            const [row] = await this.client(input.tx)
                .select()
                .from(integrationEvents)
                .where(eq(integrationEvents.naturalKey, input.naturalKey))
                .limit(1);
            return row ?? null;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'findByNaturalKey',
                context: { naturalKey: input.naturalKey },
                error
            });
        }
    }

    /**
     * Reads one page of the machine feed (spec 7.9): non-quarantined events of the
     * given types with `seq > afterSeq`, ascending by `seq`. Historical events are
     * served like any other.
     *
     * @param input - The subscribed types, the cursor, the page size and an optional transaction.
     * @returns Up to `limit` events.
     * @throws DbError if the query fails.
     */
    async listFeedPage(
        input: ListIntegrationFeedPageInput
    ): Promise<readonly SelectIntegrationEvent[]> {
        if (input.eventTypes.length === 0) return [];
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationEvents)
                .where(
                    and(
                        gt(integrationEvents.seq, input.afterSeq),
                        isNull(integrationEvents.quarantinedAt),
                        inArray(integrationEvents.type, [
                            ...input.eventTypes
                        ] as SelectIntegrationEvent['type'][])
                    )
                )
                .orderBy(asc(integrationEvents.seq))
                .limit(input.limit);
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'listFeedPage',
                context: { afterSeq: input.afterSeq, limit: input.limit },
                error
            });
        }
    }

    /**
     * Reads the highest `seq` written, or 0 when the table is empty. Read under the
     * relay lock it is a safe fan-out bound: no writer is in flight, so no event
     * with a lower `seq` can still commit (D-1).
     *
     * @param input - Optional transaction.
     * @returns The highest `seq`, or 0.
     * @throws DbError if the query fails.
     */
    async readMaxSeq(input: ReadIntegrationEventMaxSeqInput = {}): Promise<number> {
        try {
            const [row] = await this.client(input.tx)
                .select({ maxSeq: sql<string | null>`max(${integrationEvents.seq})` })
                .from(integrationEvents);
            return row?.maxSeq === null || row?.maxSeq === undefined ? 0 : Number(row.maxSeq);
        } catch (error) {
            failIntegrationModel({ entity: ENTITY_NAME, method: 'readMaxSeq', context: {}, error });
        }
    }

    /**
     * Finds the `seq` of the `size`-th PUSHABLE event above `afterSeq` (any type,
     * neither historical nor quarantined), so a fan-out run can bound how many events
     * it considers. Historical and quarantined events never get a delivery, so they do
     * not count: a large backfill is skipped over in one run instead of delaying live
     * push in proportion to its size. Null when fewer than `size` pushable events lie
     * above it.
     *
     * @param input - The window start, its size and an optional transaction.
     * @returns The window's last `seq`, or null.
     * @throws DbError if the query fails.
     */
    async findWindowEndSeq(input: FindIntegrationEventWindowEndSeqInput): Promise<number | null> {
        try {
            const [row] = await this.client(input.tx)
                .select({ seq: integrationEvents.seq })
                .from(integrationEvents)
                .where(
                    and(
                        gt(integrationEvents.seq, input.afterSeq),
                        eq(integrationEvents.historical, false),
                        isNull(integrationEvents.quarantinedAt)
                    )
                )
                .orderBy(asc(integrationEvents.seq))
                .offset(Math.max(0, input.size - 1))
                .limit(1);
            return row ? Number(row.seq) : null;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'findWindowEndSeq',
                context: { afterSeq: input.afterSeq, size: input.size },
                error
            });
        }
    }

    /**
     * Finds events by id (the delivery step loads the events it claimed).
     *
     * @param input - The ids and an optional transaction.
     * @returns The events found, in no particular order.
     * @throws DbError if the query fails.
     */
    async findByIds(
        input: FindIntegrationEventsByIdsInput
    ): Promise<readonly SelectIntegrationEvent[]> {
        if (input.ids.length === 0) return [];
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationEvents)
                .where(inArray(integrationEvents.id, [...input.ids]));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'findByIds',
                context: { count: input.ids.length },
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationEventModel}. */
export const integrationEventModel = new IntegrationEventModel();
