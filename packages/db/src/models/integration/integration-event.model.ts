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

import { eq } from 'drizzle-orm';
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
}

/** Singleton instance of {@link IntegrationEventModel}. */
export const integrationEventModel = new IntegrationEventModel();
