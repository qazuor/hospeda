/**
 * Shared fixtures of the HOS-2780 PR 5 outbox suites: a client with throwaway
 * credentials, `user.created` drafts, stored events and deliveries in a given state.
 * Every helper takes the client to write with: a rolled-back transaction, or the test
 * database itself for the suites that need COMMITTED rows.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
    type DrizzleClient,
    inArray,
    integrationDeliveries,
    integrationEvents,
    sql
} from '@repo/db';
import {
    type IntegrationEventDraft,
    insertIntegrationEvents
} from '../../../src/services/integration';

/** Inserts a client with throwaway credentials; returns its id. */
export async function insertClient(tx: DrizzleClient): Promise<string> {
    const slug = `outbox-admin-${randomUUID().slice(0, 8)}`;
    const result = await tx.execute<{ id: string }>(
        sql`INSERT INTO integration_client (slug, name, event_types, scopes, api_key_hash, signing_secret_enc)
            VALUES (${slug}, 'Outbox admin', ARRAY['user.created']::varchar[], ARRAY['events:read']::varchar[],
                    ${randomBytes(32).toString('hex')}, '{"ciphertext":"c","iv":"i","authTag":"t"}'::jsonb)
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

/** A `user.created` draft; `email: ''` makes it quarantined. */
export function userDraft(input: { readonly email?: string } = {}): IntegrationEventDraft {
    const userId = randomUUID();
    const at = new Date('2026-01-01T00:00:00.000Z');
    return {
        type: 'user.created',
        occurredAt: at,
        subject: { userId, vertical: null },
        naturalKey: `user.created:outbox-admin:${userId}`,
        data: {
            userId,
            email: input.email ?? `outbox-admin-${userId}@example.com`,
            displayName: null,
            firstName: null,
            lastName: null,
            phones: { mobile: null, whatsapp: null, work: null, home: null },
            city: null,
            region: null,
            createdAt: at.toISOString()
        }
    } as IntegrationEventDraft;
}

/** Inserts drafts; returns their ids and their shared `created_at`. */
export async function insertEvents(tx: DrizzleClient, drafts: readonly IntegrationEventDraft[]) {
    await insertIntegrationEvents({ tx, drafts });
    const rows = await tx
        .select({
            id: integrationEvents.id,
            naturalKey: integrationEvents.naturalKey,
            createdAt: integrationEvents.createdAt
        })
        .from(integrationEvents)
        .where(
            inArray(
                integrationEvents.naturalKey,
                drafts.map((draft) => draft.naturalKey)
            )
        );
    const ids = drafts.map(
        (draft) => rows.find((row) => row.naturalKey === draft.naturalKey)?.id ?? ''
    );
    return { ids, createdAt: rows[0]?.createdAt ?? new Date() };
}

/** Inserts one delivery in a given state. */
export async function insertDelivery(input: {
    readonly tx: DrizzleClient;
    readonly clientId: string;
    readonly eventId: string;
    readonly status: 'pending' | 'delivered' | 'failed' | 'dead';
    readonly lockedUntil?: Date;
}): Promise<string> {
    const [row] = await input.tx
        .insert(integrationDeliveries)
        .values({
            clientId: input.clientId,
            eventId: input.eventId,
            status: input.status,
            attempts: input.status === 'pending' ? 0 : 6,
            firstAttemptAt: input.status === 'pending' ? null : new Date('2026-01-01T00:00:00Z'),
            nextAttemptAt: new Date('2026-01-08T00:00:00Z'),
            lastHttpStatus: input.status === 'delivered' ? 200 : 503,
            lastError: input.status === 'delivered' ? null : 'http_503',
            lockedUntil: input.lockedUntil ?? null
        })
        .returning({ id: integrationDeliveries.id });
    return String(row?.id);
}
