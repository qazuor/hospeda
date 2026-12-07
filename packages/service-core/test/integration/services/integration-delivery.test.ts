/**
 * HOS-2780 PR 4 against PostgreSQL: clients, fan-out and delivery.
 *
 * - AC-15: fan-out creates deliveries only for active clients with a webhook and
 *   for subscribed types; never for a historical or quarantined event; a client
 *   created or re-activated later does not get older events by push.
 * - AC-13: every attempt carries the contract headers, a signature the consumer
 *   verifies over `<timestamp>.<raw body>`, a FRESH timestamp per retry, and the
 *   double signature during a secret rotation.
 * - AC-14 (stored side): a 503 is recorded failed with the backoff and a class,
 *   a later 2xx delivered; a leased row is skipped until its lease expires.
 * - Client service: the key and secret are revealed once, stored as hash and
 *   ciphertext only, and rotation keeps the previous key for the grace period.
 *
 * Other suites share this database (and may hold the relay lock), so every
 * assertion is scoped to this file's clients and events, and the fan-out is
 * retried while the lock is held.
 */
import { createHmac, randomUUID } from 'node:crypto';
import {
    eq,
    inArray,
    integrationClientModel,
    integrationClients,
    integrationDeliveries,
    integrationEvents
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    createIntegrationClient,
    deliverIntegrationEvents,
    fanOutIntegrationDeliveries,
    type IntegrationClientServiceDeps,
    type IntegrationClientVault,
    type IntegrationEventDraft,
    type IntegrationWebhookRequest,
    insertIntegrationEvents,
    rotateIntegrationClientKey,
    rotateIntegrationClientSecret,
    updateIntegrationClient
} from '../../../src/services/integration';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const LOCK_RETRY_DEADLINE_MS = 20_000;
/**
 * The claim is global: rows of the claim suite (run in parallel on this database)
 * can be due too, so each run takes enough rows to always reach this file's own.
 */
const BATCH = 1000;

/** A reversible fake of the apps/api vault: the real crypto is tested there. */
const vault: IntegrationClientVault = {
    hashApiKey: ({ apiKey }) => createHmac('sha256', 'test-pepper').update(apiKey).digest('hex'),
    encryptSecret: ({ plaintext }) => ({
        ciphertext: Buffer.from(plaintext).toString('base64'),
        iv: 'iv',
        authTag: 'tag'
    }),
    decryptSecret: ({ ciphertext }) => Buffer.from(ciphertext, 'base64').toString('utf8')
};

const admin: Actor = {
    id: randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW, PermissionEnum.INTEGRATION_CLIENT_MANAGE]
} as Actor;

let clock = new Date('2026-12-01T10:00:00.000Z');
const testClock = { now: () => clock };
const deps: IntegrationClientServiceDeps = { vault, clock: testClock, nodeEnv: 'test' };

const ownedClientIds: string[] = [];
const suffix = randomUUID().slice(0, 8);

function userDraft(input: {
    readonly type?: 'user.created' | 'user.updated';
    readonly historical?: boolean;
    readonly email?: string;
}): IntegrationEventDraft {
    const userId = randomUUID();
    const type = input.type ?? 'user.created';
    return {
        type,
        occurredAt: clock,
        historical: input.historical ?? false,
        subject: { userId, vertical: null },
        naturalKey: `${type}:pr4:${userId}`,
        data: {
            userId,
            email: input.email ?? `pr4-${userId}@example.com`,
            displayName: null,
            firstName: null,
            lastName: null,
            phones: { mobile: null, whatsapp: null, work: null, home: null },
            city: null,
            region: null,
            createdAt: clock.toISOString()
        }
    } as IntegrationEventDraft;
}

/** Inserts drafts and returns their ids, in draft order. */
async function insertEvents(drafts: readonly IntegrationEventDraft[]): Promise<string[]> {
    await insertIntegrationEvents({ drafts, now: clock });
    const keys = drafts.map((draft) => draft.naturalKey);
    const rows = await getServiceTestDb()
        .select({ id: integrationEvents.id, naturalKey: integrationEvents.naturalKey })
        .from(integrationEvents)
        .where(inArray(integrationEvents.naturalKey, keys));
    return keys.map((key) => {
        const row = rows.find((candidate) => candidate.naturalKey === key);
        if (!row) throw new Error(`event ${key} was not stored`);
        return row.id;
    });
}

/** Runs the fan-out, retrying while another suite holds the relay lock. */
async function fanOut(input: { readonly windowSize?: number } = {}) {
    const deadline = Date.now() + LOCK_RETRY_DEADLINE_MS;
    for (;;) {
        const result = await fanOutIntegrationDeliveries({ clock: testClock, ...input });
        if (result.skippedReason === null) return result;
        if (Date.now() > deadline) throw new Error('relay lock held for too long');
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
}

async function deliveriesOf(clientId: string) {
    return getServiceTestDb()
        .select()
        .from(integrationDeliveries)
        .where(eq(integrationDeliveries.clientId, clientId));
}

async function createClient(input: {
    readonly webhookUrl?: string | null;
    readonly eventTypes?: readonly string[];
    readonly active?: boolean;
}) {
    const reveal = await createIntegrationClient({
        actor: admin,
        deps,
        input: {
            slug: `pr4-${suffix}-${ownedClientIds.length}`,
            name: 'PR4 test client',
            webhookUrl:
                input.webhookUrl === undefined ? 'https://crm.example.com/hook' : input.webhookUrl,
            eventTypes: input.eventTypes ?? ['user.created'],
            scopes: ['events:read'],
            active: input.active ?? true
        }
    });
    ownedClientIds.push(reveal.client.id);
    return reveal;
}

beforeAll(() => {
    getServiceTestDb();
});

afterAll(async () => {
    if (ownedClientIds.length > 0) {
        const db = getServiceTestDb();
        await db
            .delete(integrationDeliveries)
            .where(inArray(integrationDeliveries.clientId, ownedClientIds));
        await db.delete(integrationClients).where(inArray(integrationClients.id, ownedClientIds));
    }
    await closeServiceTestPool();
});

describe('integration client service', () => {
    it('reveals the key and secret once and stores only the hash and the ciphertext', async () => {
        // Act
        const reveal = await createClient({});

        // Assert
        expect(reveal.apiKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(reveal.signingSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(JSON.stringify(reveal.client)).not.toContain(reveal.apiKey ?? 'x');
        const stored = await integrationClientModel.findById({ id: reveal.client.id });
        expect(stored?.apiKeyHash).toBe(vault.hashApiKey({ apiKey: reveal.apiKey ?? '' }));
        expect(JSON.stringify(stored)).not.toContain(reveal.apiKey ?? 'x');
        expect(JSON.stringify(stored)).not.toContain(reveal.signingSecret ?? 'x');
        expect(
            vault.decryptSecret(stored?.signingSecretEnc ?? vault.encryptSecret({ plaintext: '' }))
        ).toBe(reveal.signingSecret);
    });

    it('refuses a duplicate slug, a non-https webhook and an actor without the permission', async () => {
        // Arrange
        const { client } = await createClient({});
        const viewer = { ...admin, permissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW] } as Actor;

        // Act + Assert
        await expect(
            createIntegrationClient({
                actor: admin,
                deps,
                input: { slug: client.slug, name: 'x', eventTypes: ['user.created'], scopes: [] }
            })
        ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
        await expect(
            updateIntegrationClient({
                actor: admin,
                deps,
                id: client.id,
                input: { webhookUrl: 'http://crm.example.com/hook' }
            })
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        await expect(
            rotateIntegrationClientKey({ actor: viewer, deps, id: client.id, input: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            rotateIntegrationClientKey({ actor: admin, deps, id: randomUUID(), input: {} })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('keeps the previous key for the grace period and revokes it at once with 0', async () => {
        // Arrange
        const created = await createClient({});
        const oldHash = vault.hashApiKey({ apiKey: created.apiKey ?? '' });

        // Act
        const rotated = await rotateIntegrationClientKey({
            actor: admin,
            deps,
            id: created.client.id,
            input: { graceHours: 2 }
        });

        // Assert: both keys authenticate during the grace period, only the new after.
        const newHash = vault.hashApiKey({ apiKey: rotated.apiKey ?? '' });
        expect(rotated.client.previousApiKeyExpiresAt).toEqual(
            new Date(clock.getTime() + 2 * 3600_000)
        );
        expect(
            await integrationClientModel.findByApiKeyHash({ apiKeyHash: oldHash, now: clock })
        ).toMatchObject({
            id: created.client.id
        });
        const afterGrace = new Date(clock.getTime() + 2 * 3600_000 + 1);
        expect(
            await integrationClientModel.findByApiKeyHash({ apiKeyHash: oldHash, now: afterGrace })
        ).toBeNull();
        expect(
            await integrationClientModel.findByApiKeyHash({ apiKeyHash: newHash, now: afterGrace })
        ).toMatchObject({ id: created.client.id });

        // Act: an immediate rotation drops the previous key.
        const immediate = await rotateIntegrationClientKey({
            actor: admin,
            deps,
            id: created.client.id,
            input: { graceHours: 0 }
        });

        // Assert
        expect(immediate.client.previousApiKeyExpiresAt).toBeNull();
        expect(
            await integrationClientModel.findByApiKeyHash({ apiKeyHash: newHash, now: clock })
        ).toBeNull();
    });

    it('refuses a grace period over 7 days', async () => {
        // Arrange
        const { client } = await createClient({});

        // Act + Assert
        await expect(
            rotateIntegrationClientSecret({
                actor: admin,
                deps,
                id: client.id,
                input: { graceHours: 169 }
            })
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });
});

describe('fan-out (AC-15)', () => {
    it('pushes only subscribed, live, non-historical events to active clients with a webhook', async () => {
        // Arrange
        const subscribed = await createClient({});
        const inactive = await createClient({ active: false });
        const noWebhook = await createClient({ webhookUrl: null });
        const [live, historical, quarantined, unsubscribed] = await insertEvents([
            userDraft({}),
            userDraft({ historical: true }),
            userDraft({ email: '' }),
            userDraft({ type: 'user.updated' })
        ]);

        // Act
        await fanOut();
        await fanOut();

        // Assert
        const pushed = (await deliveriesOf(subscribed.client.id)).map((row) => row.eventId);
        expect(pushed).toContain(live);
        expect(pushed).not.toContain(historical);
        expect(pushed).not.toContain(quarantined);
        expect(pushed).not.toContain(unsubscribed);
        expect(pushed.filter((id) => id === live)).toHaveLength(1);
        expect(await deliveriesOf(inactive.client.id)).toHaveLength(0);
        expect(await deliveriesOf(noWebhook.client.id)).toHaveLength(0);
        const [quarantinedRow] = await getServiceTestDb()
            .select({ quarantinedAt: integrationEvents.quarantinedAt })
            .from(integrationEvents)
            .where(eq(integrationEvents.id, quarantined ?? ''));
        expect(quarantinedRow?.quarantinedAt).not.toBeNull();
    });

    it('a large historical backlog does not delay the next live event (window counts live events)', async () => {
        // Arrange: 2,500 historical events (a backfill) and then one live event, with a
        // window of 100: counting the historical ones would take 26 runs to reach it.
        const client = await createClient({});
        await insertEvents(Array.from({ length: 2500 }, () => userDraft({ historical: true })));
        const [live] = await insertEvents([userDraft({})]);

        // Act
        await fanOut({ windowSize: 100 });

        // Assert
        const pushed = (await deliveriesOf(client.client.id)).map((row) => row.eventId);
        expect(pushed).toEqual([live]);
    });

    it('never pushes events older than a client creation or re-activation', async () => {
        // Arrange
        const [before] = await insertEvents([userDraft({})]);
        const late = await createClient({ active: false });
        const [whileInactive] = await insertEvents([userDraft({})]);
        await fanOut();

        // Act
        await updateIntegrationClient({
            actor: admin,
            deps,
            id: late.client.id,
            input: { active: true }
        });
        const [afterReactivation] = await insertEvents([userDraft({})]);
        await fanOut();

        // Assert
        const pushed = (await deliveriesOf(late.client.id)).map((row) => row.eventId);
        expect(pushed).not.toContain(before);
        expect(pushed).not.toContain(whileInactive);
        expect(pushed).toContain(afterReactivation);
    });
});

describe('delivery (AC-13, AC-14)', () => {
    it('signs each attempt with a fresh timestamp, double-signs during a rotation, and records outcomes', async () => {
        // Arrange
        const created = await createClient({});
        const [eventId] = await insertEvents([userDraft({})]);
        await fanOut();
        const [delivery] = (await deliveriesOf(created.client.id)).filter(
            (row) => row.eventId === eventId
        );
        if (!delivery) throw new Error('no delivery created');
        const requests: IntegrationWebhookRequest[] = [];
        const statuses = [503, 200];
        const send = async (request: IntegrationWebhookRequest) => {
            if (request.headers['X-Hospeda-Delivery-Id'] !== delivery.id) {
                return { kind: 'response' as const, status: 200 };
            }
            requests.push(request);
            return { kind: 'response' as const, status: statuses.shift() ?? 500 };
        };

        // Act 1: the first attempt fails.
        const run1 = await deliverIntegrationEvents({
            clock: testClock,
            vault,
            nodeEnv: 'test',
            send,
            batchSize: BATCH
        });

        // Assert 1
        expect(run1.claimed).toBeGreaterThanOrEqual(1);
        const [failed] = await getServiceTestDb()
            .select()
            .from(integrationDeliveries)
            .where(eq(integrationDeliveries.id, delivery.id));
        expect(failed).toMatchObject({
            status: 'failed',
            attempts: 1,
            lastHttpStatus: 503,
            lastError: 'http_503',
            lockedUntil: null
        });
        expect(failed?.nextAttemptAt).toEqual(new Date(clock.getTime() + 60_000));

        // Act 2: rotate the secret, wait past the backoff, retry.
        const rotated = await rotateIntegrationClientSecret({
            actor: admin,
            deps,
            id: created.client.id,
            input: {}
        });
        clock = new Date(clock.getTime() + 61_000);
        await deliverIntegrationEvents({
            clock: testClock,
            vault,
            nodeEnv: 'test',
            send,
            batchSize: BATCH
        });

        // Assert 2: headers, signature over "<ts>.<body>", fresh timestamp, double signature.
        expect(requests).toHaveLength(2);
        const [first, second] = requests;
        for (const request of requests) {
            expect(request.headers).toMatchObject({
                'Content-Type': 'application/json',
                'X-Hospeda-Event-Id': eventId,
                'X-Hospeda-Event-Type': 'user.created',
                'X-Hospeda-Delivery-Id': delivery.id
            });
            expect(JSON.parse(request.body)).toMatchObject({ id: eventId, type: 'user.created' });
        }
        const sign = (secret: string, request: IntegrationWebhookRequest) =>
            createHmac('sha256', secret)
                .update(`${request.headers['X-Hospeda-Timestamp']}.${request.body}`)
                .digest('hex');
        expect(first?.headers['X-Hospeda-Signature']).toBe(
            `v1=${sign(created.signingSecret ?? '', first as IntegrationWebhookRequest)}`
        );
        expect(second?.headers['X-Hospeda-Timestamp']).not.toBe(
            first?.headers['X-Hospeda-Timestamp']
        );
        expect(second?.headers['X-Hospeda-Signature']).toBe(
            `v1=${sign(rotated.signingSecret ?? '', second as IntegrationWebhookRequest)},v1=${sign(created.signingSecret ?? '', second as IntegrationWebhookRequest)}`
        );
        const [delivered] = await getServiceTestDb()
            .select()
            .from(integrationDeliveries)
            .where(eq(integrationDeliveries.id, delivery.id));
        expect(delivered).toMatchObject({ status: 'delivered', attempts: 2, lastError: null });
        expect(delivered?.deliveredAt).toEqual(clock);
    });

    it('skips a leased delivery until its lease expires', async () => {
        // Arrange
        const created = await createClient({});
        const [eventId] = await insertEvents([userDraft({})]);
        await fanOut();
        const [delivery] = (await deliveriesOf(created.client.id)).filter(
            (row) => row.eventId === eventId
        );
        if (!delivery) throw new Error('no delivery created');
        await getServiceTestDb()
            .update(integrationDeliveries)
            .set({ lockedUntil: new Date(clock.getTime() + 60_000) })
            .where(eq(integrationDeliveries.id, delivery.id));
        const seen: string[] = [];
        const send = async (request: IntegrationWebhookRequest) => {
            seen.push(request.headers['X-Hospeda-Delivery-Id'] ?? '');
            return { kind: 'response' as const, status: 200 };
        };

        // Act
        await deliverIntegrationEvents({
            clock: testClock,
            vault,
            nodeEnv: 'test',
            send,
            batchSize: BATCH
        });
        const whileLeased = seen.includes(delivery.id);
        clock = new Date(clock.getTime() + 61_000);
        await deliverIntegrationEvents({
            clock: testClock,
            vault,
            nodeEnv: 'test',
            send,
            batchSize: BATCH
        });

        // Assert
        expect(whileLeased).toBe(false);
        expect(seen).toContain(delivery.id);
    });
});
