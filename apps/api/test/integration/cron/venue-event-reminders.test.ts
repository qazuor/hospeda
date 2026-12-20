/**
 * venue-event-reminders against real Postgres (HOS-2267): the dedup key leaves ONE
 * `email_outbox` row when the job runs twice, and a weekly subscription is consumed
 * (reminded_at + soft delete) once its reminder is queued while a once-only one only
 * gets `reminded_at`.
 *
 * Only the plan gate is injected (it reads the effective set of the owner, which has
 * its own coverage); the reads, the transaction, the outbox model and the preference
 * service are the real ones.
 */
import {
    destinations,
    emailOutbox,
    eq,
    getDb,
    inArray,
    initializeDb,
    resetDb,
    users,
    venueEventSubscriptions,
    venueEvents,
    venues
} from '@repo/db';
import { PublicationStatusEnum } from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/venue-notifications/unsubscribe-token', () => ({
    createVenueNotificationToken: ({ id }: { id: string }) => `token-${id}`
}));

import { runVenueEventReminders } from '../../../src/utils/venue-notifications/venue-event-reminders';
import { createDefaultVenueEventReminderPorts } from '../../../src/utils/venue-notifications/venue-event-reminders.ports';

const NOW = new Date('2099-03-05T15:05:00.000Z'); // 12:05 in Buenos Aires, a Thursday
const DAY = '2099-03-05';

let pool: Pool;
const created = { userIds: [] as string[], destinationId: '', venueId: '' };

async function makeUser(label: string): Promise<string> {
    const id = crypto.randomUUID();
    await getDb()
        .insert(users)
        .values({
            id,
            email: `vr-${label}-${id}@example.com`,
            displayName: label,
            emailVerified: true,
            lifecycleState: 'ACTIVE',
            settings: { languageWeb: 'en' }
        } as typeof users.$inferInsert);
    created.userIds.push(id);
    return id;
}

async function makeEvent(input: {
    readonly recurrence: 'once' | 'weekly';
    readonly weekday?: number;
}): Promise<string> {
    const [event] = await getDb()
        .insert(venueEvents)
        .values({
            venueId: created.venueId,
            title: input.recurrence === 'weekly' ? 'Jueves' : 'Noche',
            recurrence: input.recurrence,
            date: input.recurrence === 'once' ? DAY : null,
            weekday: input.recurrence === 'weekly' ? (input.weekday ?? 4) : null,
            startTime: '22:00',
            displayOrder: 0
        })
        .returning({ id: venueEvents.id });
    return (event as { id: string }).id;
}

async function subscribe(userId: string, eventId: string): Promise<string> {
    const [row] = await getDb()
        .insert(venueEventSubscriptions)
        .values({
            userId,
            venueId: created.venueId,
            venueEventId: eventId,
            remindForDate: DAY,
            createdAt: new Date('2099-03-01T12:00:00.000Z')
        })
        .returning({ id: venueEventSubscriptions.id });
    return (row as { id: string }).id;
}

const portsWithGate = (allowed: boolean) =>
    createDefaultVenueEventReminderPorts({
        readGate: async ({ venues: list }) =>
            allowed
                ? new Map(list.map((venue) => [venue.id, true] as const))
                : new Map<string, boolean>()
    });

async function outboxOf(userId: string) {
    return getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId));
}

async function subscriptionOf(id: string) {
    const [row] = await getDb()
        .select()
        .from(venueEventSubscriptions)
        .where(eq(venueEventSubscriptions.id, id));
    return row;
}

beforeAll(async () => {
    const connectionString = process.env.HOSPEDA_TEST_DATABASE_URL;
    if (!connectionString) throw new Error('HOSPEDA_TEST_DATABASE_URL is required');
    pool = new Pool({ connectionString });
    initializeDb(pool);
    const uid = crypto.randomUUID().slice(0, 8);
    const ownerId = await makeUser('owner');
    created.destinationId = crypto.randomUUID();
    created.venueId = crypto.randomUUID();
    await getDb()
        .insert(destinations)
        .values({
            id: created.destinationId,
            slug: `vr-dest-${uid}`,
            name: 'Venue Destination',
            destinationType: 'CITY',
            level: 4,
            path: `/vr/dest-${uid}`,
            summary: 'summary',
            description: 'description',
            location: {
                state: 'Entre Rios',
                country: 'Argentina',
                coordinates: { lat: '-32.48', long: '-58.23' }
            },
            media: {
                featuredImage: { moderationState: 'APPROVED', url: 'https://example.com/d.jpg' }
            },
            lifecycleState: 'ACTIVE'
        } as typeof destinations.$inferInsert);
    await getDb()
        .insert(venues)
        .values({
            id: created.venueId,
            slug: `vr-venue-${uid}`,
            name: 'La Parrilla',
            summary: 'summary',
            description: 'A venue description long enough for the integration test.',
            type: 'RESTAURANT',
            businessLines: ['food'],
            ownerId,
            destinationId: created.destinationId,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1
        } as typeof venues.$inferInsert);
});

afterAll(async () => {
    const db = getDb();
    if (created.userIds.length > 0) {
        await db.delete(emailOutbox).where(inArray(emailOutbox.recipientUserId, created.userIds));
    }
    await db.delete(venues).where(eq(venues.id, created.venueId));
    await db.delete(destinations).where(eq(destinations.id, created.destinationId));
    if (created.userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, created.userIds));
    }
    resetDb();
    await pool.end();
});

describe('venue-event-reminders (real Postgres)', () => {
    it('running twice leaves ONE outbox row, and a once subscription only gets reminded_at', async () => {
        const userId = await makeUser('once');
        const eventId = await makeEvent({ recurrence: 'once' });
        const subscriptionId = await subscribe(userId, eventId);

        const first = await runVenueEventReminders({ now: NOW, ports: portsWithGate(true) });
        const second = await runVenueEventReminders({ now: NOW, ports: portsWithGate(true) });

        const rows = await outboxOf(userId);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            template: 'venue_event_reminder',
            dedupKey: `${userId}|venue_event_reminder|venue_event:${eventId}:reminder:${DAY}`
        });
        expect(rows[0]?.payload).toMatchObject({
            locale: 'en',
            eventTitle: 'Noche',
            startTime: '22:00',
            unsubscribeToken: `token-${subscriptionId}`
        });
        expect(first.processed).toBeGreaterThanOrEqual(1);
        // The second run finds the row already reminded: nothing new is queued.
        expect(second.processed).toBe(0);

        const subscription = await subscriptionOf(subscriptionId);
        expect(subscription?.remindedAt).not.toBeNull();
        expect(subscription?.deletedAt).toBeNull();
    });

    it('enqueueing the same reminder twice (two instances racing) leaves ONE outbox row', async () => {
        const userId = await makeUser('dedup');
        const eventId = await makeEvent({ recurrence: 'once' });
        const subscriptionId = await subscribe(userId, eventId);
        const input = {
            subscriptionId,
            userId,
            now: NOW,
            softDelete: false,
            recipientEmail: 'dedup@example.com',
            payload: { probe: true },
            dedupKey: `${userId}|venue_event_reminder|venue_event:${eventId}:reminder:${DAY}`
        };
        const ports = portsWithGate(true);

        const first = await ports.enqueueAndClose(input);
        const second = await ports.enqueueAndClose(input);

        expect(first.enqueued).toBe(true);
        expect(second.enqueued).toBe(false);
        expect(await outboxOf(userId)).toHaveLength(1);
    });

    it('a weekly subscription is consumed (reminded_at and soft delete) after its reminder is queued', async () => {
        const userId = await makeUser('weekly');
        const eventId = await makeEvent({ recurrence: 'weekly', weekday: 4 });
        const subscriptionId = await subscribe(userId, eventId);

        await runVenueEventReminders({ now: NOW, ports: portsWithGate(true) });

        expect(await outboxOf(userId)).toHaveLength(1);
        const subscription = await subscriptionOf(subscriptionId);
        expect(subscription?.remindedAt).not.toBeNull();
        expect(subscription?.deletedAt).not.toBeNull();
        expect(subscription?.deletedById).toBe(userId);
    });

    it('a venue without the gate leaves no outbox row and reminded_at null', async () => {
        const userId = await makeUser('nogate');
        const eventId = await makeEvent({ recurrence: 'once' });
        const subscriptionId = await subscribe(userId, eventId);

        await runVenueEventReminders({ now: NOW, ports: portsWithGate(false) });

        expect(await outboxOf(userId)).toHaveLength(0);
        expect((await subscriptionOf(subscriptionId))?.remindedAt).toBeNull();
    });
});
