/**
 * @file integration-fact.model.ts
 *
 * Lean model for `integration_fact` (HOS-2780 D-2).
 *
 * **Why lean and not BaseModelImpl:** facts are inserted only by the database
 * trigger `integration_capture()`, and deleted or marked failed only by the relay's
 * translate step (`@repo/service-core`, `services/integration/`). This model reads
 * the backlog and clears the failure mark (`requeueFailedFacts`), nothing else.
 * Exposing `create` here would invite the TS writer that
 * `scripts/check-integration-outbox-writers.ts` forbids (AC-20).
 */

import { and, inArray, isNotNull, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { integrationFacts } from '../../schemas/integration/integration-fact.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationFact';

/** Input of {@link IntegrationFactModel.readBacklog}. */
export interface ReadIntegrationFactBacklogInput {
    readonly tx?: DrizzleClient;
}

/** The backlog of one captured table. */
export interface IntegrationFactTableBacklog {
    readonly tableName: string;
    /** Facts waiting to be read (not failed). */
    readonly pending: number;
    /** Facts marked failed, waiting for a requeue. */
    readonly failed: number;
    /** Capture instant of the oldest pending fact; null when none. */
    readonly oldestCapturedAt: Date | null;
}

/** How many facts wait for translation and since when, in total and per table. */
export interface IntegrationFactBacklog {
    /** Facts not yet translated and not failed (committed or not, as seen by this snapshot). */
    readonly pending: number;
    /** Capture instant of the oldest pending fact; null when none. */
    readonly oldestCapturedAt: Date | null;
    /** Facts marked failed. */
    readonly failed: number;
    /** The same counts per captured table, ordered by table name. */
    readonly byTable: readonly IntegrationFactTableBacklog[];
}

/** Input of {@link IntegrationFactModel.requeueFailedFacts}. */
export interface RequeueFailedIntegrationFactsInput {
    /** The failed facts to requeue; every failed fact when omitted. */
    readonly ids?: readonly number[];
    readonly tx?: DrizzleClient;
}

/** Lean model for the trigger-written `integration_fact` table. */
export class IntegrationFactModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Reads the translation backlog: the lag signal of spec section 7.2 (a long
     * transaction anywhere holds the snapshot xmin back and delays facts), split per
     * table so facts that wait for a translator are told apart from real lag.
     *
     * @param input - Optional transaction.
     * @returns The pending and failed counts and the oldest pending instant, in total and per table.
     * @throws DbError if the query fails.
     */
    async readBacklog(
        input: ReadIntegrationFactBacklogInput = {}
    ): Promise<IntegrationFactBacklog> {
        try {
            const pendingFilter = sql`${integrationFacts.failedAt} IS NULL`;
            const rows = await this.client(input.tx)
                .select({
                    tableName: integrationFacts.tableName,
                    pending: sql<number>`(count(*) FILTER (WHERE ${pendingFilter}))::int`,
                    failed: sql<number>`(count(*) FILTER (WHERE ${integrationFacts.failedAt} IS NOT NULL))::int`,
                    oldestCapturedAt: sql<
                        string | null
                    >`(min(${integrationFacts.capturedAt}) FILTER (WHERE ${pendingFilter}))::text`
                })
                .from(integrationFacts)
                .groupBy(integrationFacts.tableName)
                .orderBy(integrationFacts.tableName);
            const byTable = rows.map((row) => ({
                tableName: row.tableName,
                pending: row.pending,
                failed: row.failed,
                oldestCapturedAt: row.oldestCapturedAt ? new Date(row.oldestCapturedAt) : null
            }));
            const oldest = byTable
                .map((row) => row.oldestCapturedAt)
                .filter((value): value is Date => value !== null)
                .sort((a, b) => a.getTime() - b.getTime())[0];
            return {
                pending: byTable.reduce((sum, row) => sum + row.pending, 0),
                oldestCapturedAt: oldest ?? null,
                failed: byTable.reduce((sum, row) => sum + row.failed, 0),
                byTable
            };
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'readBacklog',
                context: {},
                error
            });
        }
    }

    /**
     * The capture instant of the oldest pending (not failed) fact of `tables`: the
     * cheap lag probe the relay runs when its read returned nothing (a long
     * transaction holding the snapshot xmin back leaves facts unreadable).
     *
     * @param input - The tables to look at, and an optional transaction.
     * @returns The oldest capture instant, or null when no such fact exists.
     * @throws DbError if the query fails.
     */
    async readOldestPending(input: {
        readonly tables: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<Date | null> {
        if (input.tables.length === 0) return null;
        try {
            const [row] = await this.client(input.tx)
                .select({
                    oldest: sql<string | null>`min(${integrationFacts.capturedAt})::text`
                })
                .from(integrationFacts)
                .where(
                    and(
                        sql`${integrationFacts.failedAt} IS NULL`,
                        inArray(integrationFacts.tableName, [...input.tables])
                    )
                );
            return row?.oldest ? new Date(row.oldest) : null;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'readOldestPending',
                context: { tables: input.tables.length },
                error
            });
        }
    }

    /**
     * Makes failed facts readable again by clearing `failed_at` and `failure_reason`.
     * The admin requeue action (HOS-2780 PR 5) calls this; a fact that is not
     * failed is left untouched.
     *
     * @param input - Optional ids (every failed fact when omitted) and transaction.
     * @returns How many facts were requeued.
     * @throws DbError if the update fails.
     */
    async requeueFailedFacts(
        input: RequeueFailedIntegrationFactsInput = {}
    ): Promise<{ readonly requeued: number }> {
        if (input.ids && input.ids.length === 0) return { requeued: 0 };
        try {
            const failed = isNotNull(integrationFacts.failedAt);
            const rows = await this.client(input.tx)
                .update(integrationFacts)
                .set({ failedAt: null, failureReason: null })
                .where(
                    input.ids ? and(failed, inArray(integrationFacts.id, [...input.ids])) : failed
                )
                .returning({ id: integrationFacts.id });
            return { requeued: rows.length };
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'requeueFailedFacts',
                context: { ids: input.ids?.length ?? 'all' },
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationFactModel}. */
export const integrationFactModel = new IntegrationFactModel();
