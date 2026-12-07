/**
 * @file integration-client.model.ts
 *
 * Model for `integration_client` (HOS-2780 G-3, spec 7.7).
 *
 * Reads for the relay and the feed auth middleware, and the writes the admin client
 * service needs (create, update, rotate). The key hash and the encrypted secret are
 * produced by that service (`@repo/service-core`, `services/integration/`); this
 * model only stores them and never logs them: no method puts a hash, a secret or a
 * key in its error context.
 */

import { and, asc, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    type InsertIntegrationClient,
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

/** Input of {@link IntegrationClientModel.findById}. */
export interface FindIntegrationClientByIdInput {
    readonly id: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationClientModel.listActive} and {@link IntegrationClientModel.listLive}. */
export interface ListIntegrationClientsInput {
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationClientModel.findByApiKeyHash}. */
export interface FindIntegrationClientByApiKeyHashInput {
    /** `HMAC-SHA256(pepper, key)` hex of the presented key. */
    readonly apiKeyHash: string;
    /** Instant a previous key must still be valid at. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationClientModel.insert}. */
export interface InsertIntegrationClientInput {
    readonly values: InsertIntegrationClient;
    readonly tx?: DrizzleClient;
}

/** Columns {@link IntegrationClientModel.updateById} may change. */
export type IntegrationClientPatch = Partial<
    Pick<
        InsertIntegrationClient,
        | 'name'
        | 'active'
        | 'webhookUrl'
        | 'eventTypes'
        | 'fanOutSeq'
        | 'apiKeyHash'
        | 'previousApiKeyHash'
        | 'previousApiKeyExpiresAt'
        | 'signingSecretEnc'
        | 'previousSigningSecretEnc'
        | 'previousSigningSecretExpiresAt'
    >
>;

/** Input of {@link IntegrationClientModel.updateById}. */
export interface UpdateIntegrationClientByIdInput {
    readonly id: string;
    readonly patch: IntegrationClientPatch;
    /** Written as `updated_at`. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationClientModel.advanceFanOutSeq}. */
export interface AdvanceIntegrationClientFanOutSeqInput {
    readonly id: string;
    /** The new cursor; ignored unless it is above the stored one. */
    readonly fanOutSeq: number;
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
                redact: true,
                method: 'findBySlug',
                context: { slug: input.slug },
                error
            });
        }
    }

    /**
     * Finds a live (not soft-deleted) client by id.
     *
     * @param input - The id and an optional transaction.
     * @returns The client, or null.
     * @throws DbError if the query fails.
     */
    async findById(input: FindIntegrationClientByIdInput): Promise<SelectIntegrationClient | null> {
        try {
            const [row] = await this.client(input.tx)
                .select()
                .from(integrationClients)
                .where(
                    and(eq(integrationClients.id, input.id), isNull(integrationClients.deletedAt))
                )
                .limit(1);
            return row ?? null;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'findById',
                context: { id: input.id },
                error
            });
        }
    }

    /**
     * Finds the live client a presented API key belongs to (spec 7.8 step 2): its
     * current key hash, or its previous one while the rotation grace period runs.
     * The caller still compares the found hash in constant time.
     *
     * @param input - The presented key's hash, the instant to judge the grace period at, and an optional transaction.
     * @returns The client, or null.
     * @throws DbError if the query fails.
     */
    async findByApiKeyHash(
        input: FindIntegrationClientByApiKeyHashInput
    ): Promise<SelectIntegrationClient | null> {
        try {
            const [row] = await this.client(input.tx)
                .select()
                .from(integrationClients)
                .where(
                    and(
                        isNull(integrationClients.deletedAt),
                        or(
                            eq(integrationClients.apiKeyHash, input.apiKeyHash),
                            and(
                                eq(integrationClients.previousApiKeyHash, input.apiKeyHash),
                                gt(integrationClients.previousApiKeyExpiresAt, input.now)
                            )
                        )
                    )
                )
                .limit(1);
            return row ?? null;
        } catch (error) {
            // The hash is deliberately left out of the context.
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'findByApiKeyHash',
                context: {},
                error
            });
        }
    }

    /**
     * Lists the live, active clients (the fan-out population of spec 7.6), oldest first.
     *
     * @param input - Optional transaction.
     * @returns The active clients.
     * @throws DbError if the query fails.
     */
    async listActive(
        input: ListIntegrationClientsInput = {}
    ): Promise<readonly SelectIntegrationClient[]> {
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationClients)
                .where(
                    and(eq(integrationClients.active, true), isNull(integrationClients.deletedAt))
                )
                .orderBy(asc(integrationClients.createdAt));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'listActive',
                context: {},
                error
            });
        }
    }

    /**
     * Lists every live (not soft-deleted) client, active or not, oldest first.
     *
     * @param input - Optional transaction.
     * @returns The clients.
     * @throws DbError if the query fails.
     */
    async listLive(
        input: ListIntegrationClientsInput = {}
    ): Promise<readonly SelectIntegrationClient[]> {
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationClients)
                .where(isNull(integrationClients.deletedAt))
                .orderBy(asc(integrationClients.createdAt));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'listLive',
                context: {},
                error
            });
        }
    }

    /**
     * Inserts a client.
     *
     * @param input - The row values and an optional transaction.
     * @returns The inserted client.
     * @throws DbError if the insert fails (a duplicate slug or key hash included).
     */
    async insert(input: InsertIntegrationClientInput): Promise<SelectIntegrationClient> {
        try {
            const [row] = await this.client(input.tx)
                .insert(integrationClients)
                .values(input.values)
                .returning();
            if (!row) throw new Error('insert returned no row');
            return row;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'insert',
                context: { slug: input.values.slug },
                error
            });
        }
    }

    /**
     * Updates a live client.
     *
     * @param input - The id, the columns to change, the instant written as `updated_at`, and an optional transaction.
     * @returns The updated client, or null when no live client has that id.
     * @throws DbError if the update fails.
     */
    async updateById(
        input: UpdateIntegrationClientByIdInput
    ): Promise<SelectIntegrationClient | null> {
        try {
            const [row] = await this.client(input.tx)
                .update(integrationClients)
                .set({ ...input.patch, updatedAt: input.now })
                .where(
                    and(eq(integrationClients.id, input.id), isNull(integrationClients.deletedAt))
                )
                .returning();
            return row ?? null;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'updateById',
                context: { id: input.id, fields: Object.keys(input.patch) },
                error
            });
        }
    }

    /**
     * Moves a client's fan-out cursor forward (never back) without touching
     * `updated_at`: it moves every relay run and is not an admin edit.
     *
     * @param input - The client, the new cursor and an optional transaction.
     * @throws DbError if the update fails.
     */
    async advanceFanOutSeq(input: AdvanceIntegrationClientFanOutSeqInput): Promise<void> {
        try {
            await this.client(input.tx)
                .update(integrationClients)
                .set({ fanOutSeq: input.fanOutSeq })
                .where(
                    and(
                        eq(integrationClients.id, input.id),
                        lt(integrationClients.fanOutSeq, input.fanOutSeq)
                    )
                );
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                redact: true,
                method: 'advanceFanOutSeq',
                context: { id: input.id, fanOutSeq: input.fanOutSeq },
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationClientModel}. */
export const integrationClientModel = new IntegrationClientModel();
