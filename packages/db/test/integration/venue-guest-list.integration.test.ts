import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { listingPurgeModel } from '../../src/models/listing/listing-purge.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venueEvents } from '../../src/schemas/venue/venue_event.dbschema.ts';
import {
    venueEventGuestLists,
    venueGuestListEntries
} from '../../src/schemas/venue/venue_event_guest_list.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

/** SQLSTATE of a failed statement, wherever the driver put it (`code` or `cause.code`). */
async function sqlState(run: () => Promise<unknown>): Promise<string | undefined> {
    try {
        await run();
    } catch (error) {
        const direct = (error as { code?: string }).code;
        const cause = (error as { cause?: { code?: string } }).cause?.code;
        return direct ?? cause;
    }
    return undefined;
}

/** Inserts owner, destination, venue, one event, one list and returns their ids. */
async function seedList(tx: DrizzleClient) {
    const owner = testData.user();
    const guest = testData.user();
    const destination = testData.destination();
    await tx.insert(users).values([owner, guest]);
    await tx.insert(destinations).values(destination);
    const venue = await new VenueModel().create(
        {
            name: `Guest list fixture ${crypto.randomUUID()}`,
            slug: `gl-${crypto.randomUUID()}`,
            summary: 'summary',
            description: 'description',
            ownerId: owner.id,
            destinationId: destination.id,
            type: 'BAR',
            businessLines: ['nightlife']
        } as never,
        tx
    );
    const [event] = await tx
        .insert(venueEvents)
        .values({
            venueId: venue.id,
            title: 'Noche',
            recurrence: 'once',
            date: '2099-01-01',
            startTime: '23:00',
            displayOrder: 0
        })
        .returning({ id: venueEvents.id });
    const [list] = await tx
        .insert(venueEventGuestLists)
        .values({ eventId: event?.id as string, capacity: 10 })
        .returning({ id: venueEventGuestLists.id });
    return {
        venueId: venue.id as string,
        eventId: event?.id as string,
        listId: list?.id as string,
        guestId: guest.id as string
    };
}

const entry = (listId: string, userId: string, over: Record<string, unknown> = {}) => ({
    guestListId: listId,
    occurrenceDate: '2099-01-01',
    userId,
    displayName: 'Ana',
    partySize: 2,
    shortCode: 'ABCD2345',
    ...over
});

describe('venue guest list tables (HOS-2274)', () => {
    it('AC-6: allows one live entry per (list, date, user) and frees it after cancel', async () => {
        await withTestTransaction(async (tx) => {
            const { listId, guestId } = await seedList(tx);
            await tx.insert(venueGuestListEntries).values(entry(listId, guestId));

            const duplicate = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner.insert(venueGuestListEntries).values(entry(listId, guestId));
                })
            );
            expect(duplicate).toBe('23505');

            await tx
                .update(venueGuestListEntries)
                .set({ status: 'CANCELLED_BY_GUEST' })
                .where(sql`guest_list_id = ${listId}`);
            const again = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner.insert(venueGuestListEntries).values(entry(listId, guestId));
                })
            );
            expect(again).toBeUndefined();
        });
    });

    it('allows the same guest on another date of the same list', async () => {
        await withTestTransaction(async (tx) => {
            const { listId, guestId } = await seedList(tx);
            await tx.insert(venueGuestListEntries).values(entry(listId, guestId));
            const other = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner
                        .insert(venueGuestListEntries)
                        .values(entry(listId, guestId, { occurrenceDate: '2099-01-08' }));
                })
            );
            expect(other).toBeUndefined();
        });
    });

    it('RESTRICT: an event with a list, and a list with entries, cannot be deleted', async () => {
        await withTestTransaction(async (tx) => {
            const { eventId, listId, guestId } = await seedList(tx);
            await tx.insert(venueGuestListEntries).values(entry(listId, guestId));

            const eventDelete = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner.execute(sql`DELETE FROM venue_events WHERE id = ${eventId}`);
                })
            );
            const listDelete = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner.execute(
                        sql`DELETE FROM venue_event_guest_list WHERE id = ${listId}`
                    );
                })
            );

            expect(eventDelete).toBe('23503');
            expect(listDelete).toBe('23503');
        });
    });

    it('CHECKs (extras): capacity > 0, companions 0..10, close offset 0..1440, party 1..11', async () => {
        await withTestTransaction(async (tx) => {
            const { eventId, listId, guestId } = await seedList(tx);
            const bad = async (statement: ReturnType<typeof sql>) =>
                sqlState(() =>
                    tx.transaction(async (inner) => {
                        await inner.execute(statement);
                    })
                );

            expect(
                await bad(sql`UPDATE venue_event_guest_list SET capacity = 0 WHERE id = ${listId}`)
            ).toBe('23514');
            expect(
                await bad(
                    sql`UPDATE venue_event_guest_list SET max_companions = 11 WHERE id = ${listId}`
                )
            ).toBe('23514');
            expect(
                await bad(
                    sql`UPDATE venue_event_guest_list SET closes_before_start_minutes = 1441 WHERE id = ${listId}`
                )
            ).toBe('23514');
            expect(
                await sqlState(() =>
                    tx.transaction(async (inner) => {
                        await inner
                            .insert(venueGuestListEntries)
                            .values(entry(listId, guestId, { partySize: 12 }));
                    })
                )
            ).toBe('23514');
            // The unlimited sentinel fits the int4 column.
            expect(
                await bad(
                    sql`UPDATE venue_event_guest_list SET capacity = 2147483647 WHERE id = ${listId}`
                )
            ).toBeUndefined();
            expect(eventId).toBeTruthy();
        });
    });

    it('the listing purge removes entries and lists before the events, without failing on RESTRICT', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, listId, guestId, eventId } = await seedList(tx);
            await tx.insert(venueGuestListEntries).values(entry(listId, guestId));

            await listingPurgeModel.purgeListingContent({
                tx,
                vertical: 'venue',
                listingId: venueId,
                at: new Date('2026-12-01T00:00:00.000Z')
            });

            const counts = await tx.execute(sql<{ events: number; lists: number; entries: number }>`
                SELECT
                  (SELECT count(*)::int FROM venue_events WHERE id = ${eventId}) AS events,
                  (SELECT count(*)::int FROM venue_event_guest_list WHERE id = ${listId}) AS lists,
                  (SELECT count(*)::int FROM venue_guest_list_entry WHERE guest_list_id = ${listId}) AS entries`);
            expect(counts.rows[0]).toEqual({ events: 0, lists: 0, entries: 0 });
        });
    });
});
