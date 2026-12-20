/**
 * Fixtures of the venue guest list integration tests (HOS-2274).
 *
 * Rows are COMMITTED (the service opens its own transaction and the concurrency
 * test needs several connections), so {@link registerGuestListHooks} cleans up
 * after every test in FK-safe order.
 */
import {
    type DrizzleClient,
    destinations,
    eq,
    inArray,
    schema,
    setDb,
    users,
    venueEventGuestLists,
    venueEvents,
    venueGuestListEntries,
    venues
} from '@repo/db';
import type { PermissionEnum } from '@repo/schemas';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import type { VenueGuestListNotifier } from '../../../src/services/venue-guest-list/venue-guest-list.ports';
import { VenueGuestListService } from '../../../src/services/venue-guest-list/venue-guest-list.service';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb, seedVenue } from './helpers';

export const DATE = '2099-03-06'; // a Friday
export const EARLY = new Date('2099-03-01T15:00:00Z');

export interface Fixture {
    readonly ownerId: string;
    readonly destinationId: string;
    readonly venueId: string;
    readonly eventId: string;
}

export const created: { fixtures: Fixture[]; userIds: string[] } = { fixtures: [], userIds: [] };

export const actorOf = (id: string, permissions: PermissionEnum[] = []): Actor =>
    ({ id, role: 'USER', permissions }) as unknown as Actor;

export async function makeUser(name: string | null = 'Ana Test'): Promise<Actor> {
    const db = getServiceTestDb();
    const id = crypto.randomUUID();
    await db.insert(users).values({
        id,
        email: `vgl-${id}@example.com`,
        displayName: name,
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    created.userIds.push(id);
    return actorOf(id);
}

export async function makeFixture(over: { recurrence?: 'once' | 'weekly' } = {}): Promise<Fixture> {
    const db = getServiceTestDb();
    const seeded = await seedVenue(db, { publicationStatus: 'PUBLISHED' as never });
    await db
        .update(venues)
        .set({ businessLines: ['nightlife'] })
        .where(eq(venues.id, seeded.venueId));
    const weekly = over.recurrence === 'weekly';
    const [event] = await db
        .insert(venueEvents)
        .values({
            venueId: seeded.venueId,
            title: 'Noche',
            recurrence: weekly ? 'weekly' : 'once',
            date: weekly ? null : DATE,
            weekday: weekly ? 5 : null,
            startTime: '23:00',
            displayOrder: 0
        })
        .returning({ id: venueEvents.id });
    const fixture = { ...seeded, eventId: (event as { id: string }).id };
    created.fixtures.push(fixture);
    return fixture;
}

export function makeService(
    over: { now?: Date; notifier?: VenueGuestListNotifier } = {}
): VenueGuestListService {
    return new VenueGuestListService({
        now: () => over.now ?? EARLY,
        ...(over.notifier ? { notifier: over.notifier } : {})
    });
}

export async function configure(
    service: VenueGuestListService,
    fixture: Fixture,
    config: { capacity: number; closesBeforeStartMinutes?: number; maxCompanions?: number }
) {
    const result = await service.configure({
        actor: actorOf(fixture.ownerId),
        venueId: fixture.venueId,
        eventId: fixture.eventId,
        config: {
            closesBeforeStartMinutes: 0,
            maxCompanions: 3,
            isOpen: true,
            ...config
        }
    });
    expect(result.error).toBeUndefined();
    return result.data;
}

/** Registers the DB hooks of a guest list integration file. */
export function registerGuestListHooks(): void {
    beforeAll(() => {
        getServiceTestDb();
    });

    afterEach(async () => {
        const db = getServiceTestDb();
        for (const f of created.fixtures) {
            const lists = await db
                .select({ id: venueEventGuestLists.id })
                .from(venueEventGuestLists)
                .innerJoin(venueEvents, eq(venueEventGuestLists.eventId, venueEvents.id))
                .where(eq(venueEvents.venueId, f.venueId));
            const listIds = lists.map((l) => l.id);
            if (listIds.length > 0) {
                await db
                    .delete(venueGuestListEntries)
                    .where(inArray(venueGuestListEntries.guestListId, listIds));
                await db
                    .delete(venueEventGuestLists)
                    .where(inArray(venueEventGuestLists.id, listIds));
            }
            await db.delete(venues).where(eq(venues.id, f.venueId));
            await db.delete(destinations).where(eq(destinations.id, f.destinationId));
        }
        if (created.userIds.length > 0) {
            await db.delete(users).where(inArray(users.id, created.userIds));
        }
        for (const f of created.fixtures) await db.delete(users).where(eq(users.id, f.ownerId));
        created.fixtures = [];
        created.userIds = [];
    });

    // The service runs on a WIDE pool: the helper pool holds 5 connections, which
    // serialises a 20-way race into 4 waves and can hide a missing row lock.
    let widePool: Pool | undefined;
    beforeAll(() => {
        widePool = new Pool({ connectionString: process.env.HOSPEDA_TEST_DATABASE_URL, max: 25 });
        setDb(drizzle({ client: widePool, schema }) as unknown as DrizzleClient);
    });

    afterAll(async () => {
        await widePool?.end();
        await closeServiceTestPool();
    });
}
