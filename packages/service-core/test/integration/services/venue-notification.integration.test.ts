/**
 * Real-DB tests of the venue notification subscriptions (HOS-2266): follow a
 * venue, "Avisame" on one event, "Mi cuenta", the owner counts and the audience
 * reader the notice jobs consume.
 *
 * Rows are COMMITTED (the service opens its own transactions), so the hooks
 * delete what each test created.
 */
import {
    destinations,
    eq,
    inArray,
    users,
    venueEventSubscriptions,
    venueEvents,
    venueFollows,
    venues
} from '@repo/db';
import {
    PublicationStatusEnum,
    ServiceErrorCode,
    VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP,
    VENUE_FOLLOWS_PER_USER_CAP
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
    listEventSubscriberUserIds,
    listFollowerUserIds
} from '../../../src/services/venue-notification/venue-notification.audience';
import { VenueNotificationSubscriptionService } from '../../../src/services/venue-notification/venue-notification.service';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb, seedVenue } from './helpers';

const NOW = new Date('2099-03-01T15:00:00Z');
const FUTURE = '2099-03-06';

const created = {
    venueIds: [] as string[],
    destinationIds: [] as string[],
    userIds: [] as string[]
};

const actorOf = (id: string): Actor => ({ id, role: 'USER', permissions: [] }) as unknown as Actor;
const gateOf = (value: boolean) => async (input: { readonly venueIds: readonly string[] }) =>
    new Map(input.venueIds.map((id) => [id, value] as const));

interface Fixture {
    readonly ownerId: string;
    readonly venueId: string;
    readonly eventId: string;
}

async function makeUser(): Promise<Actor> {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(users)
        .values({
            id,
            email: `vn-${id}@example.com`,
            displayName: 'Ana Test',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        } as typeof users.$inferInsert);
    created.userIds.push(id);
    return actorOf(id);
}

async function makeFixture(
    over: { publicationStatus?: PublicationStatusEnum } = {}
): Promise<Fixture> {
    const db = getServiceTestDb();
    const seeded = await seedVenue(db, {
        publicationStatus: over.publicationStatus ?? PublicationStatusEnum.PUBLISHED
    });
    created.venueIds.push(seeded.venueId);
    created.destinationIds.push(seeded.destinationId);
    created.userIds.push(seeded.ownerId);
    const [event] = await db
        .insert(venueEvents)
        .values({
            venueId: seeded.venueId,
            title: 'Noche',
            recurrence: 'once',
            date: FUTURE,
            startTime: '23:00',
            displayOrder: 0
        })
        .returning({ id: venueEvents.id });
    return { ...seeded, eventId: (event as { id: string }).id };
}

async function addEvent(
    venueId: string,
    values: Partial<typeof venueEvents.$inferInsert> = {}
): Promise<string> {
    const [event] = await getServiceTestDb()
        .insert(venueEvents)
        .values({
            venueId,
            title: 'Otro',
            recurrence: 'once',
            date: FUTURE,
            startTime: '21:00',
            displayOrder: 1,
            ...values
        })
        .returning({ id: venueEvents.id });
    return (event as { id: string }).id;
}

const makeService = (
    over: {
        gate?: boolean | 'missing' | 'throws' | 'empty';
        ownerEntitled?: boolean | 'missing' | 'throws';
    } = {}
) =>
    new VenueNotificationSubscriptionService({
        now: () => NOW,
        ...(over.gate === 'missing'
            ? {}
            : {
                  isNotificationsEnabled:
                      over.gate === 'throws'
                          ? async () => {
                                throw new Error('gate down');
                            }
                          : over.gate === 'empty'
                            ? async () => new Map<string, boolean>()
                            : gateOf(over.gate ?? true)
              }),
        ...(over.ownerEntitled === 'missing'
            ? {}
            : {
                  isOwnerEntitled:
                      over.ownerEntitled === 'throws'
                          ? async () => {
                                throw new Error('plan read down');
                            }
                          : async () =>
                                over.ownerEntitled === true || over.ownerEntitled === undefined
              })
    });

beforeAll(() => {
    getServiceTestDb();
});

afterEach(async () => {
    const db = getServiceTestDb();
    if (created.venueIds.length > 0) {
        await db.delete(venues).where(inArray(venues.id, created.venueIds));
        await db.delete(destinations).where(inArray(destinations.id, created.destinationIds));
    }
    if (created.userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, created.userIds));
    }
    created.venueIds = [];
    created.destinationIds = [];
    created.userIds = [];
});

afterAll(async () => closeServiceTestPool());

const followRows = async (userId: string, venueId: string) =>
    getServiceTestDb()
        .select()
        .from(venueFollows)
        .where(eq(venueFollows.userId, userId))
        .then((rows) => rows.filter((row) => row.venueId === venueId));

const subRows = async (userId: string, eventId: string) =>
    getServiceTestDb()
        .select()
        .from(venueEventSubscriptions)
        .where(eq(venueEventSubscriptions.userId, userId))
        .then((rows) => rows.filter((row) => row.venueEventId === eventId));

describe('followVenue', () => {
    it('AC-1: creates one active row and a repeated PUT is a no-op', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();

        // Act
        const first = await service.followVenue({ actor: tourist, venueId: f.venueId });
        const second = await service.followVenue({ actor: tourist, venueId: f.venueId });

        // Assert
        expect(first.data).toEqual({ following: true });
        expect(second.data).toEqual({ following: true });
        const rows = await followRows(tourist.id, f.venueId);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.deletedAt).toBeNull();
    });

    it('reactivates the closed row instead of piling new ones', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();
        await service.followVenue({ actor: tourist, venueId: f.venueId });
        const [original] = await followRows(tourist.id, f.venueId);
        await service.unfollowVenue({ actor: tourist, venueId: f.venueId });

        // Act
        const again = await service.followVenue({ actor: tourist, venueId: f.venueId });

        // Assert
        expect(again.data).toEqual({ following: true });
        const rows = await followRows(tourist.id, f.venueId);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.id).toBe(original?.id);
        expect(rows[0]?.deletedAt).toBeNull();
    });

    it('AC-10: the owner cannot follow their own venue (422)', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();

        // Act
        const result = await service.followVenue({
            actor: actorOf(f.ownerId),
            venueId: f.venueId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(await followRows(f.ownerId, f.venueId)).toHaveLength(0);
    });

    it('AC-2: gate false answers 422 NOTIFICATIONS_NOT_AVAILABLE and writes nothing', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();

        // Act
        const result = await makeService({ gate: false }).followVenue({
            actor: tourist,
            venueId: f.venueId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('NOTIFICATIONS_NOT_AVAILABLE');
        expect(await followRows(tourist.id, f.venueId)).toHaveLength(0);
    });

    it.each([
        'missing',
        'throws',
        'empty'
    ] as const)('fails closed when the gate is %s', async (gate) => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();

        // Act
        const result = await makeService({ gate }).followVenue({
            actor: tourist,
            venueId: f.venueId
        });

        // Assert
        expect(result.error?.reason).toBe('NOTIFICATIONS_NOT_AVAILABLE');
    });

    it('answers 404 for an unpublished venue and for an unknown id', async () => {
        // Arrange
        const service = makeService();
        const draft = await makeFixture({ publicationStatus: PublicationStatusEnum.DRAFT });
        const tourist = await makeUser();

        // Act
        const unpublished = await service.followVenue({ actor: tourist, venueId: draft.venueId });
        const unknown = await service.followVenue({
            actor: tourist,
            venueId: crypto.randomUUID()
        });

        // Assert
        expect(unpublished.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(unknown.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('answers 401 to the guest actor', async () => {
        // Arrange
        const f = await makeFixture();
        const guest = {
            id: '00000000-0000-4000-8000-000000000000',
            roles: ['GUEST'],
            permissions: []
        } as unknown as Actor;

        // Act
        const result = await makeService().followVenue({ actor: guest, venueId: f.venueId });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.UNAUTHORIZED);
    });

    it('refuses the 101st follow with LIMIT_REACHED and keeps idempotency at the cap', async () => {
        // Arrange
        const service = makeService();
        const tourist = await makeUser();
        const fixtures: Fixture[] = [];
        for (let index = 0; index <= VENUE_FOLLOWS_PER_USER_CAP; index += 1) {
            fixtures.push(await makeFixture());
        }
        const db = getServiceTestDb();
        await db.insert(venueFollows).values(
            fixtures.slice(0, VENUE_FOLLOWS_PER_USER_CAP).map((f) => ({
                userId: tourist.id,
                venueId: f.venueId
            }))
        );

        // Act
        const over = await service.followVenue({
            actor: tourist,
            venueId: (fixtures.at(-1) as Fixture).venueId
        });
        const repeat = await service.followVenue({
            actor: tourist,
            venueId: (fixtures[0] as Fixture).venueId
        });

        // Assert
        expect(over.error?.code).toBe(ServiceErrorCode.LIMIT_REACHED);
        expect(over.error?.details).toMatchObject({ maxAllowed: VENUE_FOLLOWS_PER_USER_CAP });
        expect(repeat.data).toEqual({ following: true });
    }, 60_000);
});

describe('unfollowVenue', () => {
    it('AC-5: works with the gate false and is idempotent', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();
        await makeService().followVenue({ actor: tourist, venueId: f.venueId });
        const closedGate = makeService({ gate: false });

        // Act
        const first = await closedGate.unfollowVenue({ actor: tourist, venueId: f.venueId });
        const second = await closedGate.unfollowVenue({ actor: tourist, venueId: f.venueId });

        // Assert
        expect(first.data).toEqual({ following: false });
        expect(second.data).toEqual({ following: false });
        const [row] = await followRows(tourist.id, f.venueId);
        expect(row?.deletedAt).not.toBeNull();
        expect(row?.deletedById).toBe(tourist.id);
    });

    it('answers 404 only when the venue does not exist', async () => {
        // Arrange
        const tourist = await makeUser();

        // Act
        const result = await makeService().unfollowVenue({
            actor: tourist,
            venueId: crypto.randomUUID()
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('subscribeToEvent ("Avisame")', () => {
    it('AC-4: creates a row with the venue id, idempotently, and is independent of following', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();

        // Act
        const first = await service.subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });
        const second = await service.subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });

        // Assert
        expect(first.data).toMatchObject({ subscribed: true });
        expect(second.data).toMatchObject({ subscribed: true });
        const rows = await subRows(tourist.id, f.eventId);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.venueId).toBe(f.venueId);
        expect(rows[0]?.remindForDate).toBe(FUTURE);
        expect(await followRows(tourist.id, f.venueId)).toHaveLength(0);
    });

    it('reactivates a closed row and clears the previous reminder state', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();
        await service.subscribeToEvent({ actor: tourist, venueId: f.venueId, eventId: f.eventId });
        const [original] = await subRows(tourist.id, f.eventId);
        await getServiceTestDb()
            .update(venueEventSubscriptions)
            .set({ remindForDate: FUTURE, remindedAt: NOW, deletedAt: NOW })
            .where(eq(venueEventSubscriptions.id, original?.id as string));

        // Act
        await service.subscribeToEvent({ actor: tourist, venueId: f.venueId, eventId: f.eventId });

        // Assert
        const rows = await subRows(tourist.id, f.eventId);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.id).toBe(original?.id);
        expect(rows[0]?.deletedAt).toBeNull();
        expect(rows[0]?.remindedAt).toBeNull();
        expect(rows[0]?.remindForDate).toBe(FUTURE);
    });

    it('AC-4: an event of another venue is a 404', async () => {
        // Arrange
        const service = makeService();
        const mine = await makeFixture();
        const other = await makeFixture();
        const tourist = await makeUser();

        // Act
        const result = await service.subscribeToEvent({
            actor: tourist,
            venueId: mine.venueId,
            eventId: other.eventId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(await subRows(tourist.id, other.eventId)).toHaveLength(0);
    });

    it('answers 404 for an inactive event and for a once-event already past', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();
        const inactive = await addEvent(f.venueId, { isActive: false });
        const past = await addEvent(f.venueId, { date: '2000-01-01', displayOrder: 2 });

        // Act
        const a = await service.subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: inactive
        });
        const b = await service.subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: past
        });

        // Assert
        expect(a.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(b.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('HOS-3207: refuses with REMINDER_TOO_LATE when the send time already passed and writes nothing', async () => {
        // Arrange: NOW is Sunday 12:00 local; an event today at 14:00 was reminded Saturday 18:00.
        const f = await makeFixture();
        const tourist = await makeUser();
        const late = await addEvent(f.venueId, { date: '2099-03-01', startTime: '14:00' });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: late
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('REMINDER_TOO_LATE');
        expect(await subRows(tourist.id, late)).toHaveLength(0);
    });

    it('HOS-3207: a repeated PUT of an existing subscriber stays 200 even once the reminder can no longer be sent', async () => {
        // Arrange: the row exists (asked earlier); at NOW the event 1 h away is past its send time.
        const f = await makeFixture();
        const tourist = await makeUser();
        const late = await addEvent(f.venueId, { date: '2099-03-01', startTime: '13:00' });
        await getServiceTestDb()
            .insert(venueEventSubscriptions)
            .values({ userId: tourist.id, venueId: f.venueId, venueEventId: late });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: late
        });

        // Assert
        expect(result.data).toMatchObject({ subscribed: true });
    });

    it('HOS-3207: a weekly event already past its send time is saved for the following week', async () => {
        // Arrange: NOW is Sunday 12:00 local; a weekly Sunday 14:00 reminder left Saturday 18:00.
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 0,
            startTime: '14:00'
        });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: weekly
        });

        // Assert
        expect(result.data).toEqual({ subscribed: true, reminderDate: '2099-03-08' });
        const [row] = await subRows(tourist.id, weekly);
        expect(row?.remindForDate).toBe('2099-03-08');
        expect(row?.remindedAt).toBeNull();
        const state = await makeService().getNotificationState({
            actor: tourist,
            venueId: f.venueId
        });
        expect(state.data?.subscribedEventIds).toEqual([weekly]);
        expect(state.data?.reminderDates).toEqual({ [weekly]: '2099-03-08' });
    });

    it('HOS-3207: a weekly row closed without a mail is re-armed, and an old re-armed row keeps its date', async () => {
        // Arrange: a live weekly row the job closed (opt-out), created long ago.
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 0,
            startTime: '14:00'
        });
        await getServiceTestDb()
            .insert(venueEventSubscriptions)
            .values({
                userId: tourist.id,
                venueId: f.venueId,
                venueEventId: weekly,
                remindForDate: '2099-02-22',
                remindedAt: new Date('2099-02-21T21:00:00Z'),
                createdAt: new Date('2099-01-01T00:00:00Z')
            });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: weekly
        });
        const state = await makeService().getNotificationState({
            actor: tourist,
            venueId: f.venueId
        });

        // Assert: next week, not today's occurrence the old createdAt would allow.
        expect(result.data?.reminderDate).toBe('2099-03-08');
        const rows = await subRows(tourist.id, weekly);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.remindedAt).toBeNull();
        expect(state.data?.reminderDates).toEqual({ [weekly]: '2099-03-08' });
    });

    it('HOS-3207: a new weekly subscription skips the suspended occurrence', async () => {
        // Arrange: NOW is Sunday 2099-03-01; Friday 03-06 is suspended.
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 5,
            suspendedForDate: '2099-03-06'
        });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: weekly
        });

        // Assert
        expect(result.data).toEqual({ subscribed: true, reminderDate: '2099-03-13' });
    });

    it('HOS-3207: refuses a one-off event whose only date is suspended', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();
        const once = await addEvent(f.venueId, { suspendedForDate: FUTURE });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: once
        });

        // Assert
        expect(result.error?.reason).toBe('REMINDER_TOO_LATE');
        expect(await subRows(tourist.id, once)).toHaveLength(0);
    });

    it('HOS-3207: a suspended date out of time is not "Te avisamos", and a new PUT re-arms it', async () => {
        // Arrange: today at 13:00 local (1 h away), suspended, with a pending row on it.
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 0,
            startTime: '13:00',
            suspendedForDate: '2099-03-01'
        });
        await getServiceTestDb()
            .insert(venueEventSubscriptions)
            .values({
                userId: tourist.id,
                venueId: f.venueId,
                venueEventId: weekly,
                remindForDate: '2099-03-01',
                createdAt: new Date('2099-01-01T00:00:00Z')
            });

        // Act
        const before = await makeService().getNotificationState({
            actor: tourist,
            venueId: f.venueId
        });
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: weekly
        });

        // Assert
        expect(before.data?.subscribedEventIds).toEqual([]);
        expect(result.data?.reminderDate).toBe('2099-03-08');
        const [row] = await subRows(tourist.id, weekly);
        expect(row?.remindForDate).toBe('2099-03-08');
    });

    it('HOS-3207: refuses an event with less than 2 hours of lead', async () => {
        // Arrange: today at 13:00 local, 1 h away.
        const f = await makeFixture();
        const tourist = await makeUser();
        const soon = await addEvent(f.venueId, { date: '2099-03-01', startTime: '13:00' });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: soon
        });

        // Assert
        expect(result.error?.reason).toBe('REMINDER_TOO_LATE');
    });

    it('subscribes to a weekly event (never past)', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 5,
            displayOrder: 2
        });

        // Act
        const result = await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: weekly
        });

        // Assert
        expect(result.data).toMatchObject({ subscribed: true });
        const [row] = await subRows(tourist.id, weekly);
        expect(row?.remindForDate).toBe(FUTURE); // Friday 2099-03-06, NOW is Sunday 2099-03-01
    });

    it.each([
        ['21:00', '2099-03-01'], // Sunday today, start still ahead (NOW = 12:00 local)
        ['10:00', '2099-03-08'] // Sunday today already started: next Sunday
    ])('a weekly Sunday event at %s reminds for %s', async (startTime, expected) => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 0,
            startTime,
            displayOrder: 2
        });

        // Act
        await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: weekly
        });

        // Assert
        const [row] = await subRows(tourist.id, weekly);
        expect(row?.remindForDate).toBe(expected);
    });

    it('the owner cannot subscribe to their own event (422)', async () => {
        // Arrange
        const f = await makeFixture();

        // Act
        const result = await makeService().subscribeToEvent({
            actor: actorOf(f.ownerId),
            venueId: f.venueId,
            eventId: f.eventId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });

    it('gate false answers 422 NOTIFICATIONS_NOT_AVAILABLE', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();

        // Act
        const result = await makeService({ gate: false }).subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('NOTIFICATIONS_NOT_AVAILABLE');
        expect(await subRows(tourist.id, f.eventId)).toHaveLength(0);
    });

    it('refuses the 201st active subscription; a past event does not eat the cap', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();
        const db = getServiceTestDb();
        const inserted = await db
            .insert(venueEvents)
            .values(
                Array.from({ length: VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP + 1 }, (_, index) => ({
                    venueId: f.venueId,
                    title: `E${index}`,
                    recurrence: 'weekly' as const,
                    weekday: index % 7,
                    startTime: '20:00',
                    displayOrder: index + 10
                }))
            )
            .returning({ id: venueEvents.id });
        const pastEvent = await addEvent(f.venueId, { date: '2000-01-01', displayOrder: 400 });
        await db.insert(venueEventSubscriptions).values([
            ...inserted.slice(0, VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP).map((row) => ({
                userId: tourist.id,
                venueId: f.venueId,
                venueEventId: row.id
            })),
            { userId: tourist.id, venueId: f.venueId, venueEventId: pastEvent }
        ]);

        // Act
        const over = await service.subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: (inserted.at(-1) as { id: string }).id
        });
        // free one slot: the 200 live ones minus one, plus the inert past row
        await db
            .update(venueEventSubscriptions)
            .set({ deletedAt: NOW })
            .where(eq(venueEventSubscriptions.venueEventId, (inserted[0] as { id: string }).id));
        const afterFree = await service.subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: (inserted.at(-1) as { id: string }).id
        });

        // Assert
        expect(over.error?.code).toBe(ServiceErrorCode.LIMIT_REACHED);
        expect(over.error?.details).toMatchObject({
            maxAllowed: VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP
        });
        expect(afterFree.data).toMatchObject({ subscribed: true });
    }, 60_000);
});

describe('unsubscribeFromEvent', () => {
    it('AC-5: works with the gate false, is idempotent, and 404s on a foreign event', async () => {
        // Arrange
        const f = await makeFixture();
        const other = await makeFixture();
        const tourist = await makeUser();
        await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });
        const closedGate = makeService({ gate: false });

        // Act
        const first = await closedGate.unsubscribeFromEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });
        const second = await closedGate.unsubscribeFromEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });
        const foreign = await closedGate.unsubscribeFromEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: other.eventId
        });

        // Assert
        expect(first.data).toEqual({ subscribed: false });
        expect(second.data).toEqual({ subscribed: false });
        expect(foreign.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        const [row] = await subRows(tourist.id, f.eventId);
        expect(row?.deletedAt).not.toBeNull();
    });
});

describe('getNotificationState and listMine', () => {
    it('returns both facts in one call and only the actor own rows', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourist = await makeUser();
        const stranger = await makeUser();
        await service.followVenue({ actor: tourist, venueId: f.venueId });
        await service.subscribeToEvent({ actor: tourist, venueId: f.venueId, eventId: f.eventId });
        await service.followVenue({ actor: stranger, venueId: f.venueId });

        // Act
        const mine = await service.getNotificationState({ actor: tourist, venueId: f.venueId });
        const none = await service.getNotificationState({
            actor: await makeUser(),
            venueId: f.venueId
        });

        // Assert
        expect(mine.data).toEqual({
            following: true,
            subscribedEventIds: [f.eventId],
            unsendableEventIds: [],
            reminderDates: { [f.eventId]: FUTURE }
        });
        expect(none.data).toEqual({
            following: false,
            subscribedEventIds: [],
            unsendableEventIds: [],
            reminderDates: {}
        });
    });

    it('HOS-3207: the server decides "Te avisamos": discarded weekly rows leave, sent once rows stay, doomed pending rows are flagged', async () => {
        // Arrange: NOW is Sunday 12:00 local.
        const f = await makeFixture();
        const tourist = await makeUser();
        const db = getServiceTestDb();
        const sentOnce = await addEvent(f.venueId, { displayOrder: 2 });
        const discardedWeekly = await addEvent(f.venueId, {
            recurrence: 'weekly',
            date: null,
            weekday: 5,
            displayOrder: 3
        });
        const doomed = await addEvent(f.venueId, {
            date: '2099-03-01',
            startTime: '13:00',
            displayOrder: 4
        });
        const base = { userId: tourist.id, venueId: f.venueId };
        await db.insert(venueEventSubscriptions).values([
            { ...base, venueEventId: sentOnce, remindedAt: new Date('2099-02-28T21:00:00Z') },
            {
                ...base,
                venueEventId: discardedWeekly,
                remindedAt: new Date('2099-02-28T21:00:00Z')
            },
            { ...base, venueEventId: f.eventId },
            { ...base, venueEventId: doomed }
        ]);

        // Act
        const state = await makeService().getNotificationState({
            actor: tourist,
            venueId: f.venueId
        });

        // Assert
        expect([...(state.data?.subscribedEventIds ?? [])].sort()).toEqual(
            [sentOnce, f.eventId].sort()
        );
        expect(state.data?.unsendableEventIds).toEqual([doomed]);
    });

    it('HOS-3207: a pending weekly row whose date already passed is not "Te avisamos"', async () => {
        // Arrange: the job will soft-delete this row and a PUT re-arms it.
        const f = await makeFixture();
        const tourist = await makeUser();
        const weekly = await addEvent(f.venueId, { recurrence: 'weekly', date: null, weekday: 0 });
        await getServiceTestDb().insert(venueEventSubscriptions).values({
            userId: tourist.id,
            venueId: f.venueId,
            venueEventId: weekly,
            remindForDate: '2099-02-22'
        });

        // Act
        const state = await makeService().getNotificationState({
            actor: tourist,
            venueId: f.venueId
        });

        // Assert
        expect(state.data?.subscribedEventIds).toEqual([]);
        expect(state.data?.unsendableEventIds).toEqual([]);
        expect(state.data?.reminderDates).toEqual({});
    });

    it('AC-6: paused follows the gate and the rows survive a downgrade', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();
        await makeService().followVenue({ actor: tourist, venueId: f.venueId });
        await makeService().subscribeToEvent({
            actor: tourist,
            venueId: f.venueId,
            eventId: f.eventId
        });

        // Act
        const downgraded = await makeService({ gate: false }).listMine({ actor: tourist });
        const restored = await makeService({ gate: true }).listMine({ actor: tourist });

        // Assert
        expect(downgraded.data?.follows).toHaveLength(1);
        expect(downgraded.data?.follows[0]?.paused).toBe(true);
        expect(downgraded.data?.eventSubscriptions[0]).toMatchObject({
            paused: true,
            eventTitle: 'Noche',
            date: FUTURE,
            startTime: '23:00'
        });
        expect(restored.data?.follows[0]?.paused).toBe(false);
        expect(restored.data?.eventSubscriptions[0]?.paused).toBe(false);
    });

    it('does not list a past one-off event', async () => {
        // Arrange
        const f = await makeFixture();
        const tourist = await makeUser();
        const past = await addEvent(f.venueId, { date: '2000-01-01', displayOrder: 3 });
        await getServiceTestDb()
            .insert(venueEventSubscriptions)
            .values({ userId: tourist.id, venueId: f.venueId, venueEventId: past });

        // Act
        const result = await makeService().listMine({ actor: tourist });

        // Assert
        expect(result.data?.eventSubscriptions).toHaveLength(0);
    });
});

describe('getOwnerFollowerSummary', () => {
    it('AC-7: returns exact counts and exactly two keys, no ids and no emails', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const a = await makeUser();
        const b = await makeUser();
        await service.followVenue({ actor: a, venueId: f.venueId });
        await service.followVenue({ actor: b, venueId: f.venueId });
        await service.subscribeToEvent({ actor: a, venueId: f.venueId, eventId: f.eventId });
        const second = await addEvent(f.venueId);
        await service.subscribeToEvent({ actor: a, venueId: f.venueId, eventId: second });

        // Act
        const result = await service.getOwnerFollowerSummary({
            actor: actorOf(f.ownerId),
            venueId: f.venueId
        });

        // Assert
        expect(result.data).toEqual({ followers: 2, eventSubscribers: 1 });
        expect(Object.keys(result.data ?? {}).sort()).toEqual(['eventSubscribers', 'followers']);
        expect(JSON.stringify(result.data)).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}-/);
    });

    it('AC-7: a venue that is not the caller own is a 404, never a 403', async () => {
        // Arrange
        const f = await makeFixture();
        const stranger = await makeUser();

        // Act
        const result = await makeService().getOwnerFollowerSummary({
            actor: stranger,
            venueId: f.venueId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it.each([
        false,
        'missing',
        'throws'
    ] as const)('fails closed with 403 ENTITLEMENT_REQUIRED when the owner entitlement is %s', async (ownerEntitled) => {
        // Arrange
        const f = await makeFixture();

        // Act
        const result = await makeService({ ownerEntitled }).getOwnerFollowerSummary({
            actor: actorOf(f.ownerId),
            venueId: f.venueId
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
    });

    it('stops counting an unfollowed tourist', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const a = await makeUser();
        await service.followVenue({ actor: a, venueId: f.venueId });
        await service.unfollowVenue({ actor: a, venueId: f.venueId });

        // Act
        const result = await service.getOwnerFollowerSummary({
            actor: actorOf(f.ownerId),
            venueId: f.venueId
        });

        // Assert
        expect(result.data).toEqual({ followers: 0, eventSubscribers: 0 });
    });
});

describe('audience reader', () => {
    it('pages follower ids by keyset, active rows only, and returns nothing but ids', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const tourists = [await makeUser(), await makeUser(), await makeUser()];
        for (const t of tourists) await service.followVenue({ actor: t, venueId: f.venueId });
        await service.unfollowVenue({ actor: tourists[2] as Actor, venueId: f.venueId });
        const expected = [tourists[0] as Actor, tourists[1] as Actor].map((t) => t.id).sort();

        // Act
        const first = await listFollowerUserIds({ venueId: f.venueId, limit: 1 });
        const second = await listFollowerUserIds({
            venueId: f.venueId,
            limit: 1,
            ...(first.nextAfterId ? { afterId: first.nextAfterId } : {})
        });

        // Assert
        expect(first.userIds).toEqual([expected[0]]);
        expect(first.nextAfterId).toBe(expected[0]);
        expect(second.userIds).toEqual([expected[1]]);
        expect(second.nextAfterId).toBeNull();
    });

    it('lists event subscribers independent of following', async () => {
        // Arrange
        const service = makeService();
        const f = await makeFixture();
        const t = await makeUser();
        await service.subscribeToEvent({ actor: t, venueId: f.venueId, eventId: f.eventId });

        // Act
        const page = await listEventSubscriberUserIds({ eventId: f.eventId, limit: 10 });
        const followers = await listFollowerUserIds({ venueId: f.venueId, limit: 10 });

        // Assert
        expect(page).toEqual({ userIds: [t.id], nextAfterId: null });
        expect(followers.userIds).toEqual([]);
    });

    it('rejects an out-of-range limit', async () => {
        await expect(
            listFollowerUserIds({ venueId: crypto.randomUUID(), limit: 0 })
        ).rejects.toThrow();
    });
});
