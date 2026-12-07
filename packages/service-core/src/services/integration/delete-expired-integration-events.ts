import { type DrizzleClient, getDb, sql } from '@repo/db';

/** Days an event is kept after it was emitted (spec 7.12). */
export const INTEGRATION_EVENT_RETENTION_DAYS = 400;

/** Events deleted per statement (and per transaction). */
export const INTEGRATION_EVENT_RETENTION_BATCH_SIZE = 5000;

/** Input of {@link deleteExpiredIntegrationEvents}. */
export interface DeleteExpiredIntegrationEventsInput {
    /** The instant the 400 days count back from. */
    readonly now: Date;
    /** Events per batch. Defaults to {@link INTEGRATION_EVENT_RETENTION_BATCH_SIZE}. */
    readonly batchSize?: number;
    /**
     * Run inside this transaction (one batch, no loop) instead of opening one per
     * batch. For tests that roll back.
     */
    readonly tx?: DrizzleClient;
    /**
     * Considers only these events. For tests that share a database with other suites;
     * production never sets it.
     */
    readonly onlyEventIds?: readonly string[];
}

/** Result of {@link deleteExpiredIntegrationEvents}. */
export interface DeleteExpiredIntegrationEventsResult {
    readonly deleted: number;
    readonly cutoff: Date;
}

/** Deletes one batch under the retention session flag; returns how many rows went. */
async function deleteBatch(input: {
    readonly tx: DrizzleClient;
    readonly cutoff: Date;
    readonly limit: number;
    readonly onlyEventIds?: readonly string[];
}): Promise<number> {
    if (input.onlyEventIds?.length === 0) return 0;
    const scope = input.onlyEventIds
        ? sql`AND e.id::text IN (${sql.join(
              input.onlyEventIds.map((id) => sql`${id}`),
              sql`, `
          )})`
        : sql``;
    // The append-only trigger (extras/062) lets a DELETE through only with this flag,
    // set LOCAL to the transaction and switched off again before it ends.
    await input.tx.execute(sql`SELECT set_config('app.integration_retention', 'on', true)`);
    const result = await input.tx.execute<{ id: string }>(sql`
        DELETE FROM integration_event
        WHERE id IN (
            SELECT e.id
            FROM integration_event e
            WHERE e.created_at < ${input.cutoff}
              ${scope}
              AND NOT EXISTS (
                  SELECT 1 FROM integration_delivery d
                  WHERE d.event_id = e.id AND d.status NOT IN ('delivered', 'dead')
              )
            ORDER BY e.seq
            LIMIT ${input.limit}
        )
        RETURNING id
    `);
    await input.tx.execute(sql`SELECT set_config('app.integration_retention', 'off', true)`);
    return result.rows.length;
}

/**
 * The retention of `integration_event` (HOS-2780 spec 7.12, AC-23): deletes the events
 * emitted more than {@link INTEGRATION_EVENT_RETENTION_DAYS} days ago whose deliveries
 * are ALL terminal (`delivered` or `dead`; an event with no delivery qualifies). Their
 * deliveries go with them (FK `ON DELETE CASCADE`). An event with any `pending` or
 * `failed` delivery is kept until that delivery ends.
 *
 * Age counts from `created_at` (the envelope's `emittedAt`), not `occurred_at`: a
 * backfill event can describe a fact years old and must still stay in the feed for
 * the 400 days after it was written, so a client can pull it.
 *
 * This file is the only DELETE of `integration_event` the outbox guard allows
 * (`scripts/check-integration-outbox-writers.ts`, AC-20); the trigger rejects any
 * delete without `app.integration_retention = 'on'` (AC-3).
 *
 * @param input - The clock instant, an optional batch size and an optional transaction.
 * @returns How many events were deleted and the cutoff used.
 */
export async function deleteExpiredIntegrationEvents(
    input: DeleteExpiredIntegrationEventsInput
): Promise<DeleteExpiredIntegrationEventsResult> {
    const cutoff = new Date(
        input.now.getTime() - INTEGRATION_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000
    );
    const limit = input.batchSize ?? INTEGRATION_EVENT_RETENTION_BATCH_SIZE;
    if (input.tx) {
        const deleted = await deleteBatch({
            tx: input.tx,
            cutoff,
            limit,
            onlyEventIds: input.onlyEventIds
        });
        return { deleted, cutoff };
    }
    let deleted = 0;
    for (;;) {
        const batch = await getDb().transaction((tx) =>
            deleteBatch({ tx, cutoff, limit, onlyEventIds: input.onlyEventIds })
        );
        deleted += batch;
        if (batch < limit) break;
    }
    return { deleted, cutoff };
}
