/**
 * @file integration-client.model.ts
 *
 * Model for `integration_client` (HOS-2780 G-3). PR 1 ships the table and the reads
 * the relay needs; creation, rotation and activation arrive with the admin routes
 * (PR 4/5), where the key hash and the encrypted secret are produced.
 */

import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    integrationClients,
    type SelectIntegrationClient
} from '../../schemas/integration/integration-client.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationClient';

/** Input of {@link IntegrationClientModel.findBySlug}. */
export interface FindIntegrationClientBySlugInput {
    readonly slug: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationClientModel.listActive}. */
export interface ListActiveIntegrationClientsInput {
    readonly tx?: DrizzleClient;
}

/** Model for `integration_client`. */
export class IntegrationClientModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Finds a live (not soft-deleted) client by slug.
     *
     * @param input - The slug and an optional transaction.
     * @returns The client, or null.
     * @throws DbError if the query fails.
     */
    async findBySlug(
        input: FindIntegrationClientBySlugInput
    ): Promise<SelectIntegrationClient | null> {
        try {
            const [row] = await this.client(input.tx)
                .select()
                .from(integrationClients)
                .where(
                    and(
                        eq(integrationClients.slug, input.slug),
                        isNull(integrationClients.deletedAt)
                    )
                )
                .limit(1);
            return row ?? null;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'findBySlug',
                context: { slug: input.slug },
                error
            });
        }
    }

    /**
     * Lists the live, active clients (the fan-out population of spec 7.6).
     *
     * @param input - Optional transaction.
     * @returns The active clients.
     * @throws DbError if the query fails.
     */
    async listActive(
        input: ListActiveIntegrationClientsInput = {}
    ): Promise<readonly SelectIntegrationClient[]> {
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationClients)
                .where(
                    and(eq(integrationClients.active, true), isNull(integrationClients.deletedAt))
                );
        } catch (error) {
            failIntegrationModel({ entity: ENTITY_NAME, method: 'listActive', context: {}, error });
        }
    }
}

/** Singleton instance of {@link IntegrationClientModel}. */
export const integrationClientModel = new IntegrationClientModel();
