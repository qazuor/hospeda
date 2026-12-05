/**
 * @file integration-delivery.model.ts
 *
 * Model for `integration_delivery` (HOS-2780 G-4). PR 1 ships the table and a read;
 * fan-out, claim and outcome writes arrive with the delivery step (PR 4).
 */

import { asc, eq } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    integrationDeliveries,
    type SelectIntegrationDelivery
} from '../../schemas/integration/integration-delivery.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationDelivery';

/** Input of {@link IntegrationDeliveryModel.listByEvent}. */
export interface ListIntegrationDeliveriesByEventInput {
    readonly eventId: string;
    readonly tx?: DrizzleClient;
}

/** Model for `integration_delivery`. */
export class IntegrationDeliveryModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Lists the deliveries of one event, oldest first.
     *
     * @param input - The event id and an optional transaction.
     * @returns The deliveries.
     * @throws DbError if the query fails.
     */
    async listByEvent(
        input: ListIntegrationDeliveriesByEventInput
    ): Promise<readonly SelectIntegrationDelivery[]> {
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationDeliveries)
                .where(eq(integrationDeliveries.eventId, input.eventId))
                .orderBy(asc(integrationDeliveries.createdAt));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'listByEvent',
                context: { eventId: input.eventId },
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationDeliveryModel}. */
export const integrationDeliveryModel = new IntegrationDeliveryModel();
