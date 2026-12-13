import {
    INTEGRATION_CLIENT_SCOPES,
    INTEGRATION_EVENT_TYPES,
    type IntegrationClientScope,
    type IntegrationEventType
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import {
    bigint,
    boolean,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { integrationSqlList } from './integration-sql-list.ts';

/**
 * A signing secret encrypted at rest (AES-256-GCM, base64 parts), as produced by
 * `encryptSecret` (`apps/api/src/utils/secret-vault-crypto.ts`) under
 * `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY`.
 */
export interface IntegrationEncryptedSecret {
    readonly ciphertext: string;
    readonly iv: string;
    readonly authTag: string;
}

/**
 * A consumer of outbound integration events (HOS-2780 G-3, spec 7.7, 8.1).
 *
 * Nothing here is CRM-specific: a new consumer is a new row. The API key is stored
 * only as `HMAC-SHA256(pepper, key)` hex; the signing secret must be recoverable to
 * sign, so it is stored encrypted. During a rotation the previous key hash and
 * secret stay valid until their `*_expires_at`.
 */
export const integrationClients = pgTable(
    'integration_client',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        slug: varchar('slug', { length: 64 }).notNull().unique('integration_client_slug_unique'),
        name: varchar('name', { length: 120 }).notNull(),
        active: boolean('active').notNull().default(true),
        /** Push target; null for a pull-only client. */
        webhookUrl: text('webhook_url'),
        eventTypes: varchar('event_types', { length: 64 })
            .array()
            .$type<IntegrationEventType[]>()
            .notNull()
            .default(sql`ARRAY[]::varchar[]`),
        scopes: varchar('scopes', { length: 32 })
            .array()
            .$type<IntegrationClientScope[]>()
            .notNull()
            .default(sql`ARRAY[]::varchar[]`),
        apiKeyHash: varchar('api_key_hash', { length: 64 })
            .notNull()
            .unique('integration_client_api_key_hash_unique'),
        previousApiKeyHash: varchar('previous_api_key_hash', { length: 64 }),
        previousApiKeyExpiresAt: timestamp('previous_api_key_expires_at', { withTimezone: true }),
        signingSecretEnc: jsonb('signing_secret_enc').$type<IntegrationEncryptedSecret>().notNull(),
        previousSigningSecretEnc: jsonb(
            'previous_signing_secret_enc'
        ).$type<IntegrationEncryptedSecret>(),
        previousSigningSecretExpiresAt: timestamp('previous_signing_secret_expires_at', {
            withTimezone: true
        }),
        /**
         * Fan-out cursor (HOS-2780 PR 4, spec 7.6): the highest `integration_event.seq`
         * the fan-out has already considered for this client. Fan-out only looks above
         * it, so a client created or re-activated later never gets older events by
         * push (it uses the feed or the backfill). Set to the current highest `seq` on
         * creation and on re-activation; it does not move while the kill switch is off,
         * so push resumes where it stopped.
         */
        fanOutSeq: bigint('fan_out_seq', { mode: 'number' }).notNull().default(0),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true })
    },
    (table) => ({
        integration_client_previous_api_key_hash_idx: index(
            'integration_client_previous_api_key_hash_idx'
        ).on(table.previousApiKeyHash),
        integration_client_event_types_check: check(
            'integration_client_event_types_check',
            sql`${table.eventTypes} <@ ARRAY[${integrationSqlList({ values: INTEGRATION_EVENT_TYPES })}]::varchar[]`
        ),
        integration_client_scopes_check: check(
            'integration_client_scopes_check',
            sql`${table.scopes} <@ ARRAY[${integrationSqlList({ values: INTEGRATION_CLIENT_SCOPES })}]::varchar[]`
        ),
        integration_client_previous_key_pair_check: check(
            'integration_client_previous_key_pair_check',
            sql`(${table.previousApiKeyHash} IS NULL) = (${table.previousApiKeyExpiresAt} IS NULL)`
        ),
        integration_client_fan_out_seq_check: check(
            'integration_client_fan_out_seq_check',
            sql`${table.fanOutSeq} >= 0`
        ),
        integration_client_previous_secret_pair_check: check(
            'integration_client_previous_secret_pair_check',
            sql`(${table.previousSigningSecretEnc} IS NULL) = (${table.previousSigningSecretExpiresAt} IS NULL)`
        )
    })
);

/** Insert shape of an `integration_client` row. */
export type InsertIntegrationClient = typeof integrationClients.$inferInsert;
/** Select shape of an `integration_client` row. */
export type SelectIntegrationClient = typeof integrationClients.$inferSelect;
