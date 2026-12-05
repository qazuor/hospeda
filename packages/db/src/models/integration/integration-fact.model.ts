/**
 * @file integration-fact.model.ts
 *
 * Read-only model for `integration_fact` (HOS-2780 D-2).
 *
 * **Why read-only and not BaseModelImpl:** facts are written only by the database
 * trigger `integration_capture()` and deleted only by the relay's translate step
 * (`@repo/service-core`, `services/integration/`), inside the transaction that
 * translates them. Exposing `create`/`update` here would invite the TS writer that
 * `scripts/check-integration-outbox-writers.ts` forbids (AC-20).
 */

import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { integrationFacts } from '../../schemas/integration/integration-fact.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationFact';

/** Input of {@link IntegrationFactModel.readBacklog}. */
export interface ReadIntegrationFactBacklogInput {
    readonly tx?: DrizzleClient;
}

/** How many facts wait for translation and since when. */
export interface IntegrationFactBacklog {
    /** Facts not yet translated (committed or not, as seen by this snapshot). */
    readonly pending: number;
    /** Capture instant of the oldest pending fact; null when none. */
    readonly oldestCapturedAt: Date | null;
}

/** Read-only model for the trigger-written `integration_fact` table. */
export class IntegrationFactModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Reads the translation backlog: the lag signal of spec section 7.2 (a long
     * transaction anywhere holds the snapshot xmin back and delays facts).
     *
     * @param input - Optional transaction.
     * @returns The pending count and the oldest capture instant.
     * @throws DbError if the query fails.
     */
    async readBacklog(
        input: ReadIntegrationFactBacklogInput = {}
    ): Promise<IntegrationFactBacklog> {
        try {
            const [row] = await this.client(input.tx)
                .select({
                    pending: sql<number>`count(*)::int`,
                    oldestCapturedAt: sql<string | null>`min(${integrationFacts.capturedAt})::text`
                })
                .from(integrationFacts);
            return {
                pending: row?.pending ?? 0,
                oldestCapturedAt: row?.oldestCapturedAt ? new Date(row.oldestCapturedAt) : null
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
}

/** Singleton instance of {@link IntegrationFactModel}. */
export const integrationFactModel = new IntegrationFactModel();
