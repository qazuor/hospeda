/**
 * HOS-2780 PR 4 review fixes, against PostgreSQL: the delivery claim and its writes.
 *
 * - S1: a client whose signing secret cannot be decrypted never starves the others.
 *   Its rows are deferred (no attempt burnt), so they stop heading every claim.
 * - S4: a run that outlived its lease never overwrites what a later claim wrote.
 * - Claim filter: rows of an inactive client, or of a type the client no longer
 *   subscribes to, are left alone (not sent, not marked terminal).
 *
 * The claim is global and the main delivery suite runs in parallel on the same
 * database, so this file's clock is months BEFORE that suite's: its claims never
 * see that suite's rows. That suite can still see this file's rows, so every
 * assertion here holds whichever run attempts them, and is scoped to this file's
 * clients and events.
 */
import { createHmac, randomUUID } from 'node:crypto';
import {
    eq,
    inArray,
    integrationClients,
    integrationDeliveries,
    integrationDeliveryModel,
    integrationEvents
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    createIntegrationClient,
    deliverIntegrationEvents,
    type IntegrationClientVault,
    type IntegrationEventDraft,
    type IntegrationWebhookRequest,
    insertIntegrationEvents
} from '../../../src/services/integration';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const BROKEN = 'broken-ciphertext';

/** The fake vault of the main suite, plus a ciphertext that cannot be decrypted. */
const vault: IntegrationClientVault = {
    hashApiKey: ({ apiKey }) => createHmac('sha256', 'test-pepper').update(apiKey).digest('hex'),
    encryptSecret: ({ plaintext }) => ({
        ciphertext: Buffer.from(plaintext).toString('base64'),
        iv: 'iv',
        authTag: 'tag'
    }),
    decryptSecret: ({ ciphertext }) => {
        if (ciphertext === BROKEN) throw new Error('bad auth tag');
        return Buffer.from(ciphertext, 'base64').toString('utf8');
    }
};

const admin = {
    id: randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW, PermissionEnum.INTEGRATION_CLIENT_MANAGE]
} as Actor;

const clock = new Date('2026-06-01T10:00:00.000Z');
const testClock = { now: () => clock };
const suffix = randomUUID().slice(0, 8);
const ownedClientIds: string[] = [];

async function createClient(input: {
    readonly eventTypes?: readonly string[];
    readonly active?: boolean;
}): Promise<string> {
    const { client } = await createIntegrationClient({
        actor: admin,
        deps: { vault, clock: testClock, nodeEnv: 'test' },
        input: {
            slug: `pr4-claim-${suffix}-${ownedClientIds.length}`,
            name: 'PR4 claim test client',
            webhookUrl: 'https://crm.example.com/hook',
            eventTypes: input.eventTypes ?? ['user.created'],
            scopes: ['events:read'],
            active: input.active ?? true
        }
    });
    ownedClientIds.push(client.id);
    return client.id;
}

/** Stores `count` events of `type` and returns their ids. */
async function insertEvents(input: {
    readonly count: number;
    readonly type?: 'user.created' | 'user.updated';
}): Promise<string[]> {
    const type = input.type ?? 'user.created';
    const drafts = Array.from({ length: input.count }, () => {
        const userId = randomUUID();
        return {
            type,
            occurredAt: clock,
            historical: false,
            subject: { userId, vertical: null },
            naturalKey: `${type}:pr4-claim:${userId}`,
            data: {
                userId,
                email: `pr4-claim-${userId}@example.com`,
                displayName: null,
                firstName: null,
                lastName: null,
                phones: { mobile: null, whatsapp: null, work: null, home: null },
                city: null,
                region: null,
                createdAt: clock.toISOString()
            }
        } as IntegrationEventDraft;
    });
    await insertIntegrationEvents({ drafts, now: clock });
    const rows = await getServiceTestDb()
        .select({ id: integrationEvents.id })
        .from(integrationEvents)
        .where(
            inArray(
                integrationEvents.naturalKey,
                drafts.map((draft) => draft.naturalKey)
            )
        );
    return rows.map((row) => row.id);
}

/** Inserts pending deliveries due at `dueAt`, bypassing the fan-out. */
async function insertDeliveries(input: {
    readonly clientId: string;
    readonly eventIds: readonly string[];
    readonly dueAt: Date;
}): Promise<void> {
    await getServiceTestDb()
        .insert(integrationDeliveries)
        .values(
            input.eventIds.map((eventId) => ({
                clientId: input.clientId,
                eventId,
                nextAttemptAt: input.dueAt
            }))
        );
}

async function deliveriesOf(clientId: string) {
    return getServiceTestDb()
        .select()
        .from(integrationDeliveries)
        .where(eq(integrationDeliveries.clientId, clientId));
}

/** A sender that records the delivery ids it was asked to send and answers 200. */
function recordingSender() {
    const sent: string[] = [];
    const send = async (request: IntegrationWebhookRequest) => {
        sent.push(request.headers['X-Hospeda-Delivery-Id'] ?? '');
        return { kind: 'response', status: 200 } as const;
    };
    return { sent, send };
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

describe('integration delivery claim (review fixes)', () => {
    it('S1: a client with an unreadable secret does not starve another client', async () => {
        // Arrange: A has 101 due rows ahead of B's one, and a secret that cannot be read.
        const clientA = await createClient({});
        const clientB = await createClient({});
        await getServiceTestDb()
            .update(integrationClients)
            .set({
                signingSecretEnc: { ciphertext: BROKEN, iv: 'iv', authTag: 'tag' }
            })
            .where(eq(integrationClients.id, clientA));
        const eventsA = await insertEvents({ count: 101 });
        const [eventB] = await insertEvents({ count: 1 });
        await insertDeliveries({
            clientId: clientA,
            eventIds: eventsA,
            dueAt: new Date(clock.getTime() - 60 * 60 * 1000)
        });
        await insertDeliveries({
            clientId: clientB,
            eventIds: [eventB ?? ''],
            dueAt: new Date(clock.getTime() - 60 * 1000)
        });
        const { send } = recordingSender();

        // Act: two runs of the default batch (100).
        await deliverIntegrationEvents({ clock: testClock, vault, nodeEnv: 'test', send });
        await deliverIntegrationEvents({ clock: testClock, vault, nodeEnv: 'test', send });

        // Assert: B was delivered; A's rows were deferred past the clock without
        // burning an attempt (whichever run claimed them: see the file header).
        const rowB = (await deliveriesOf(clientB)).find((row) => row.eventId === eventB);
        expect(rowB?.status).toBe('delivered');
        const rowsA = (await deliveriesOf(clientA)).filter((row) => eventsA.includes(row.eventId));
        expect(rowsA).toHaveLength(101);
        for (const row of rowsA) {
            expect(row).toMatchObject({ status: 'pending', attempts: 0 });
            expect(row.nextAttemptAt.getTime()).toBeGreaterThan(clock.getTime());
        }
    });

    it('S4: a stale writer neither records an outcome nor releases a newer lease', async () => {
        // Arrange: the row is now held by a later claim (another lease).
        const clientId = await createClient({});
        await insertDeliveries({
            clientId,
            eventIds: await insertEvents({ count: 1 }),
            dueAt: clock
        });
        const [row] = await deliveriesOf(clientId);
        if (!row) throw new Error('delivery not stored');
        const staleLease = new Date(clock.getTime() - 60 * 1000);
        const currentLease = new Date(clock.getTime() + 2 * 60 * 1000);
        await getServiceTestDb()
            .update(integrationDeliveries)
            .set({ status: 'delivered', lockedUntil: currentLease, deliveredAt: clock })
            .where(eq(integrationDeliveries.id, row.id));

        // Act
        const written = await integrationDeliveryModel.recordAttempt({
            id: row.id,
            leaseUntil: staleLease,
            now: clock,
            outcome: {
                status: 'failed',
                attempts: 1,
                firstAttemptAt: clock,
                nextAttemptAt: clock,
                lastHttpStatus: 503,
                lastError: 'http_503',
                deliveredAt: null
            }
        });
        await integrationDeliveryModel.releaseLeases({ ids: [row.id], leaseUntil: staleLease });

        // Assert
        expect(written).toBe(false);
        const [after] = await deliveriesOf(clientId);
        expect(after?.status).toBe('delivered');
        expect(after?.lastError).toBeNull();
        expect(after?.lockedUntil?.getTime()).toBe(currentLease.getTime());
    });

    it('leaves alone the rows of an unsubscribed type and of an inactive client', async () => {
        // Arrange
        const subscribed = await createClient({ eventTypes: ['user.created'] });
        const inactive = await createClient({ active: false });
        const dueAt = new Date(clock.getTime() - 30 * 1000);
        await insertDeliveries({
            clientId: subscribed,
            eventIds: await insertEvents({ count: 1, type: 'user.updated' }),
            dueAt
        });
        await insertDeliveries({
            clientId: inactive,
            eventIds: await insertEvents({ count: 1 }),
            dueAt
        });
        const { sent, send } = recordingSender();

        // Act
        await deliverIntegrationEvents({ clock: testClock, vault, nodeEnv: 'test', send });

        // Assert: not sent, still pending, untouched.
        for (const clientId of [subscribed, inactive]) {
            const [row] = await deliveriesOf(clientId);
            expect(sent).not.toContain(row?.id);
            expect(row?.status).toBe('pending');
            expect(row?.attempts).toBe(0);
            expect(row?.lockedUntil).toBeNull();
        }
    });
});
